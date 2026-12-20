import { useEffect, useRef, useState } from 'react'
import {
  Bell,
  Camera,
  Cast,
  ChevronDown,
  Clock,
  Clipboard,
  FolderOpen,
  FolderUp,
  Gamepad2,
  HardDrive,
  Image as ImageIcon,
  Laptop,
  Link2,
  Lock,
  MessageSquare,
  Monitor,
  MonitorOff,
  Pause,
  Phone,
  Pin,
  Play,
  PlusSquare,
  Power,
  QrCode,
  Radio,
  ScanLine,
  Send,
  Settings,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  SquareCheck,
  Upload,
  Usb,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  Bluetooth,
  Moon,
  RotateCcw,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import NovaMark from '../../components/NovaMark.jsx'
import { MediaConsoleCard } from '../phase4/MediaConsoleCard.jsx'
import { DAY_STRIP, getTaskMetrics } from './phase2Data.js'
import { Phase2Switch } from './Phase2Primitives.jsx'

function formatMediaTime(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function formatLiveGreetingAndDate() {
  const now = new Date()
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const dateLabel = now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
  return { greeting, dateLabel }
}

export default function HomeTab({
  state,
  permsSummary,
  transferQueue = [],
  pinnedFolders = [],
  timelineCount = 0,
  onUpdatePc,
  onToggleGroup,
  onRequestConfirm,
  onNavigateTab,
  onOpenLibraryItem,
  onOpenNewCollection,
  onOpenAddTask,
  onOpenPairing,
  onReconnect,
  onOpenPermissions,
  onOpenPhase3,
  onSendClipboardToPc,
  onRingPc,
  onLockPc,
  onToast,
}) {
  const { pc, tasks, libraryItems = [], transfers, collapsedGroups } = state
  const { done, total } = getTaskMetrics(tasks)
  const displayTransfers = transferQueue.length > 0 ? transferQueue.slice(0, 3) : transfers
  const { greeting, dateLabel } = formatLiveGreetingAndDate()
  const openTasks = (tasks || []).filter((t) => !t.done).slice(0, 3)
  const latestItem = libraryItems[0] || null
  const [selectedPlayerId, setSelectedPlayerId] = useState(null)
  const [hideOfflineTools, setHideOfflineTools] = useState(() => {
    try {
      return localStorage.getItem('amethyst.hide_offline_tools') === '1'
    } catch {
      return false
    }
  })
  const toggleHideOfflineTools = () => {
    setHideOfflineTools((prev) => {
      const next = !prev
      try {
        localStorage.setItem('amethyst.hide_offline_tools', next ? '1' : '0')
      } catch {}
      return next
    })
  }
  const pcOffline = !pc.connected
  const offlineGroupStyle = pcOffline
    ? { opacity: 0.45, filter: 'grayscale(0.6)', pointerEvents: 'none' }
    : undefined
  const mediaCarouselRef = useRef(null)
  const mediaScrollTimerRef = useRef(null)
  const [artLoadFailedKey, setArtLoadFailedKey] = useState('')
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000)

  const playersList = Array.isArray(pc.media?.players) ? pc.media.players : []
  const activeMedia =
    (selectedPlayerId && playersList.find((p) => p.playerId === selectedPlayerId)) ||
    playersList.find((p) => p.playerId === pc.media?.playerId) ||
    playersList[0] ||
    pc.media ||
    {}
  const isMediaPlaying = Boolean(activeMedia.playing)

  useEffect(() => {
    if (!isMediaPlaying) return undefined
    const id = setInterval(() => setNowSec(Date.now() / 1000), 1000)
    return () => clearInterval(id)
  }, [isMediaPlaying])

  const livePosition = (() => {
    const basePos = typeof activeMedia.position === 'number' ? activeMedia.position : 0
    if (!isMediaPlaying || !activeMedia.positionTs) return basePos
    const elapsed = Math.max(0, nowSec - activeMedia.positionTs)
    const dur = typeof activeMedia.duration === 'number' ? activeMedia.duration : Infinity
    return Math.min(dur, Math.floor(basePos + elapsed))
  })()

  if (!pc.connected) {
    return (
      <div className="m2-sky m2-sky--sheet" data-screen="main-no-pc">
        <header className="m2-header">
          <div className="m2-header-logo" aria-hidden="true">
            <NovaMark size={22} variant="white" />
          </div>
          <div className="m2-header-text">
            <h1>{greeting}</h1>
            <p>{dateLabel}</p>
          </div>
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            aria-label="Notifications"
            onClick={() => onOpenPhase3?.('alerts')}
          >
            <Bell size={19} strokeWidth={2} />
          </AppButton>
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            aria-label="Settings"
            onClick={() => onOpenPhase3?.('settings')}
          >
            <Settings size={19} strokeWidth={2} />
          </AppButton>
        </header>

        <main className="m2-scroll m2-scroll--sheet">
          <div className="m2-status-card" role="status">
            <Smartphone size={20} strokeWidth={2} color="#0A5FE0" style={{ flex: 'none' }} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>Add a PC when you’re ready</b>
              <span>Everything below already works on this phone.</span>
            </span>
            <AppButton
              variant="plain"
              className="m2-row-action"
              onClick={() => onOpenPhase3?.('disconnected')}
            >
              Reconnect
            </AppButton>
          </div>

          <div className="m2-tile-grid-4">
            <AppButton variant="plain" className="m2-quick4-card" onClick={onOpenNewCollection}>
              <PlusSquare size={20} color="#0A5FE0" strokeWidth={2} />
              <span>Save link</span>
            </AppButton>
            <AppButton variant="plain" className="m2-quick4-card" onClick={() => onNavigateTab('ask')}>
              <Sparkles size={20} color="#0A5FE0" strokeWidth={2} />
              <span>Ask</span>
            </AppButton>
            <AppButton variant="plain" className="m2-quick4-card" onClick={onOpenAddTask}>
              <SquareCheck size={20} color="#0A5FE0" strokeWidth={2} />
              <span>New task</span>
            </AppButton>
            <AppButton variant="plain" className="m2-quick4-card" onClick={() => onNavigateTab('library')}>
              <FolderOpen size={20} color="#0A5FE0" strokeWidth={2} />
              <span>Library</span>
            </AppButton>
          </div>

          <h2 className="m2-section-h2">Add a PC</h2>
          <div className="m2-group">
            <div className="m2-row">
              <span className="m2-row-ic"><QrCode size={18} strokeWidth={2} /></span>
              <span className="m2-row-copy">
                <b>Scan a QR code</b>
                <span>Pair with your computer</span>
              </span>
              <AppButton variant="plain" className="m2-row-action" onClick={() => onOpenPairing('pair')}>
                Scan
              </AppButton>
            </div>
            <div className="m2-row">
              <span className="m2-row-ic"><Link2 size={18} strokeWidth={2} /></span>
              <span className="m2-row-copy">
                <b>Enter a code</b>
                <span>From the PC’s connect screen</span>
              </span>
              <AppButton variant="plain" className="m2-row-action" onClick={() => onOpenPairing('code')}>
                Enter
              </AppButton>
            </div>
            <div className="m2-row">
              <span className="m2-row-ic"><Usb size={18} strokeWidth={2} /></span>
              <span className="m2-row-copy">
                <b>Use a USB cable</b>
                <span>No Wi-Fi needed</span>
              </span>
              <AppButton variant="plain" className="m2-row-action" onClick={() => onOpenPairing('usb')}>
                Start
              </AppButton>
            </div>
          </div>

          <h2 className="m2-section-h2">Today</h2>
          <div className="m2-group">
            {openTasks.length > 0 ? (
              openTasks.map((task) => (
                <div key={task.id} className="m2-row">
                  <span className="m2-row-ic"><SquareCheck size={18} strokeWidth={2} /></span>
                  <span className="m2-row-copy">
                    <b>{task.title}</b>
                    <span>{task.dueLabel || task.list || 'Today'}</span>
                  </span>
                  <AppButton variant="plain" className="m2-row-action" onClick={() => onNavigateTab('tasks')}>
                    Open
                  </AppButton>
                </div>
              ))
            ) : (
              <div className="m2-row">
                <span className="m2-row-ic"><SquareCheck size={18} strokeWidth={2} /></span>
                <span className="m2-row-copy">
                  <b>No open tasks</b>
                  <span>Add a task for today</span>
                </span>
                <AppButton variant="plain" className="m2-row-action" onClick={onOpenAddTask}>
                  Add
                </AppButton>
              </div>
            )}
            {latestItem && (
              <div className="m2-row">
                <span className="m2-row-ic"><FolderOpen size={18} strokeWidth={2} /></span>
                <span className="m2-row-copy">
                  <b>{latestItem.title}</b>
                  <span>Saved in Library</span>
                </span>
                <AppButton
                  variant="plain"
                  className="m2-row-action"
                  onClick={() => onOpenLibraryItem(latestItem.id)}
                >
                  Open
                </AppButton>
              </div>
            )}
          </div>

          <h2 className="m2-section-h2">Tips</h2>
          <div className="m2-group">
            <div className="m2-row">
              <span className="m2-row-ic"><Upload size={18} strokeWidth={2} /></span>
              <span className="m2-row-copy">
                <b>Share any link to Amethyst</b>
                <span>Saved to your Library</span>
              </span>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#5B6270' }}>Tip</span>
            </div>
            <div className="m2-row">
              <span className="m2-row-ic"><Sparkles size={18} strokeWidth={2} /></span>
              <span className="m2-row-copy">
                <b>Ask about anything you saved</b>
                <span>Choose your model in Ask</span>
              </span>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#5B6270' }}>Tip</span>
            </div>
          </div>
        </main>
      </div>
    )
  }

  const telemetryParts = ['Connected']
  if (typeof pc.latencyMs === 'number') telemetryParts.push(`${pc.latencyMs} ms`)
  if (typeof pc.battery === 'number') telemetryParts.push(`battery ${pc.battery}%`)

  return (
    <div className="m2-sky m2-sky--home" data-screen="main-home">
      <header className="m2-header">
        <div className="m2-header-logo" aria-hidden="true">
          <NovaMark size={22} variant="white" />
        </div>
        <div className="m2-header-text">
          <h1>{greeting}</h1>
          <p>{dateLabel}</p>
        </div>
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="Notifications"
          onClick={() => onOpenPhase3?.('alerts')}
        >
          <Bell size={19} strokeWidth={2} />
        </AppButton>
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="Pair a PC"
          onClick={() => onOpenPairing('pair')}
        >
          <QrCode size={19} strokeWidth={2} />
        </AppButton>
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="Settings"
          onClick={() => onOpenPhase3?.('settings')}
        >
          <Settings size={19} strokeWidth={2} />
        </AppButton>
      </header>

      <main className="m2-scroll">
        <section aria-label="Today progress">
          <div className="m2-day-strip">
            {DAY_STRIP.map((d) => (
              <div
                key={d.day}
                className={`m2-day-cell${d.active ? ' is-active' : ''}`}
                style={{ paddingTop: d.padTop, fontWeight: d.active ? 700 : 400 }}
              >
                <span>{d.day}</span>
                <div className="m2-day-num">{d.date}</div>
              </div>
            ))}
          </div>
          <p className="m2-hero-big">
            {done}
            <span className="m2-hero-den">/{total}</span>
          </p>
          <p className="m2-hero-sub">tasks done today</p>
        </section>

        {pc.sharingScreen && (
          <div className="m2-glass-card">
            <span className="m2-row-ic m2-row-ic--pill">
              <Cast size={18} strokeWidth={2} />
            </span>
            <span className="m2-row-copy">
              <b>Sharing your screen</b>
              <span>Tap, swipe and type from your PC</span>
            </span>
            <AppButton
              variant="plain"
              className="m2-pill-btn"
              onClick={() => onOpenPhase3?.('mirror')}
            >
              Controls
            </AppButton>
            <AppButton
              variant="plain"
              className="m2-pill-btn m2-pill-btn--dark"
              onClick={() => {
                onUpdatePc({ sharingScreen: false })
                onToast('Screen sharing stopped')
              }}
            >
              Stop
            </AppButton>
          </div>
        )}

        <section className="m2-glass-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="m2-row-ic m2-row-ic--pill">
              <Laptop size={18} strokeWidth={2} />
            </span>
            <span className="m2-row-copy">
              <b>{pc.name || 'Desktop PC'}</b>
              <span>{telemetryParts.join(', ')}</span>
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {pcOffline && (
                <>
                  <AppButton
                    variant="plain"
                    className="m2-pill-btn m2-pill-btn--light"
                    onClick={() => onReconnect?.()}
                  >
                    Reconnect
                  </AppButton>
                  <AppButton
                    variant="plain"
                    className="m2-pill-btn m2-pill-btn--light"
                    onClick={() => onOpenPairing?.('pair')}
                  >
                    Scan
                  </AppButton>
                </>
              )}
              <AppButton
                variant="plain"
                className="m2-pill-btn m2-pill-btn--light"
                onClick={() => onRequestConfirm('disconnect')}
              >
                Disconnect
              </AppButton>
            </div>
          </div>
          <div className="m2-pc-link" aria-hidden="true">
            <span className="m2-pc-dot" />
            <span className="m2-pc-bar" />
            <span className="m2-pc-dot" style={{ background: '#0A5FE0' }} />
          </div>
        </section>

        {pcOffline && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 4px 10px' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted, #8e8e93)' }}>
              PC offline · desktop tools unavailable
            </span>
            <button
              type="button"
              onClick={toggleHideOfflineTools}
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: '4px 10px',
                borderRadius: 999,
                border: '1px solid var(--border-subtle, rgba(255,255,255,0.14))',
                background: 'var(--surface-2, rgba(255,255,255,0.08))',
                color: 'inherit',
              }}
            >
              {hideOfflineTools ? 'Show offline' : 'Hide offline'}
            </button>
          </div>
        )}

        {/* Group 1: Screen, camera and input */}
        {(!pcOffline || !hideOfflineTools) && (
        <section className="m2-accordion" style={offlineGroupStyle}>
          <AppButton
            variant="plain"
            className="m2-accordion-head"
            aria-expanded={!collapsedGroups.screen}
            onClick={() => onToggleGroup('screen')}
          >
            <span>Screen, camera and input</span>
            <span
              className={`m2-accordion-chevron${!collapsedGroups.screen ? ' is-open' : ''}`}
              aria-hidden="true"
            >
              <ChevronDown size={18} />
            </span>
          </AppButton>
          <div
            className={`m2-accordion-grid${!collapsedGroups.screen ? ' is-open' : ''}`}
            aria-hidden={collapsedGroups.screen}
            inert={collapsedGroups.screen || undefined}
          >
            <div className="m2-accordion-grid-inner">
              <div className="m2-accordion-body">
              <div className="m2-tile-grid-2">
                <AppButton
                  variant="plain"
                  className="m2-tile m2-tile--primary"
                  onClick={() => onOpenPhase3?.('remote')}
                >
                  <Monitor size={17} strokeWidth={2} />
                  <span>Control PC</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => onOpenPhase3?.('deck')}
                >
                  <Gamepad2 size={17} strokeWidth={2} />
                  <span>Deck</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => onOpenPhase3?.('desk')}
                >
                  <Clock size={17} strokeWidth={2} />
                  <span>Desk clock</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => onOpenPhase3?.('camera', { autoStart: true })}
                >
                  <Camera size={17} strokeWidth={2} />
                  <span>Webcam</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => onOpenPhase3?.('mirror')}
                >
                  <Smartphone size={17} strokeWidth={2} />
                  <span>Mirror phone</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => onOpenPhase3?.('scanner')}
                >
                  <ScanLine size={17} strokeWidth={2} />
                  <span>Scan to PC</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => onOpenPhase3?.('gamepad')}
                >
                  <Gamepad2 size={17} strokeWidth={2} />
                  <span>Gamepad</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => onOpenPhase3?.('banking')}
                >
                  <ShieldCheck size={17} strokeWidth={2} />
                  <span>Banking pause</span>
                </AppButton>
              </div>
              </div>
            </div>
          </div>
        </section>
        )}

        {/* Group 2: Quick transfer and clipboard */}
        <section className="m2-accordion">
          <AppButton
            variant="plain"
            className="m2-accordion-head"
            aria-expanded={!collapsedGroups.transfer}
            onClick={() => onToggleGroup('transfer')}
          >
            <span>Quick transfer and clipboard</span>
            <span
              className={`m2-accordion-chevron${!collapsedGroups.transfer ? ' is-open' : ''}`}
              aria-hidden="true"
            >
              <ChevronDown size={18} />
            </span>
          </AppButton>
          <div
            className={`m2-accordion-grid${!collapsedGroups.transfer ? ' is-open' : ''}`}
            aria-hidden={collapsedGroups.transfer}
            inert={collapsedGroups.transfer || undefined}
          >
            <div className="m2-accordion-grid-inner">
              <div className="m2-accordion-body">
              <div className="m2-tile-grid-2">
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('files')}>
                  <Send size={17} strokeWidth={2} />
                  <span>Send files</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('shared')}>
                  <FolderUp size={17} strokeWidth={2} />
                  <span>Synced folder</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('photos')}>
                  <ImageIcon size={17} strokeWidth={2} />
                  <span>Photos</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => {
                    onSendClipboardToPc?.()
                    onOpenPhase3?.('clipboard')
                  }}
                >
                  <Clipboard size={17} strokeWidth={2} />
                  <span>Send clipboard</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('files-pc')}>
                  <HardDrive size={17} strokeWidth={2} />
                  <span>Browse PC files</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('messages')}>
                  <MessageSquare size={17} strokeWidth={2} />
                  <span>Messages</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('calls')}>
                  <Phone size={17} strokeWidth={2} />
                  <span>Calls</span>
                </AppButton>
              </div>
              {pinnedFolders.length > 0 && (
                <div className="m3-loc-strip" style={{ marginTop: 10 }} role="navigation" aria-label="Pinned folders">
                  {pinnedFolders.map((pin) => (
                    <AppButton
                      key={pin.id || pin.path}
                      variant="plain"
                      className="m3-loc-pill is-active"
                      onClick={() =>
                        pin.overlayType === 'shared'
                          ? onOpenPhase3?.('shared')
                          : onOpenPhase3?.('files-pc', { initialPath: pin.path })
                      }
                    >
                      <Pin size={12} strokeWidth={2.2} fill="#0A5FE0" />
                      <span>{pin.name}</span>
                    </AppButton>
                  ))}
                </div>
              )}
              </div>
            </div>
          </div>
        </section>

        {/* Group 3: Sound and media */}
        {(!pcOffline || !hideOfflineTools) && (
        <section className="m2-accordion" style={offlineGroupStyle}>
          <AppButton
            variant="plain"
            className="m2-accordion-head"
            aria-expanded={!collapsedGroups.sound}
            onClick={() => onToggleGroup('sound')}
          >
            <span>Sound and media</span>
            <span
              className={`m2-accordion-chevron${!collapsedGroups.sound ? ' is-open' : ''}`}
              aria-hidden="true"
            >
              <ChevronDown size={18} />
            </span>
          </AppButton>
          <div
            className={`m2-accordion-grid${!collapsedGroups.sound ? ' is-open' : ''}`}
            aria-hidden={collapsedGroups.sound}
            inert={collapsedGroups.sound || undefined}
          >
            <div className="m2-accordion-grid-inner">
              <div className="m2-accordion-body">
              <div className="m2-group" style={{ background: 'transparent', padding: 0, border: 'none', boxShadow: 'none' }}>
                <MediaConsoleCard
                  minimal
                  hideHeader={false}
                  headerLabel="Now playing"
                  pcName={pc.name}
                  pcConnected={pc.connected}
                  media={pc.media}
                  volume={pc.volume}
                  muted={Boolean(pc.muted)}
                  showVolume
                  onVolumeInput={(v) => onUpdatePc({ volume: v })}
                  onToggleMute={() => onUpdatePc({ muted: !pc.muted })}
                  onPlayPause={(pid, isPl) =>
                    onUpdatePc({
                      media: {
                        ...pc.media,
                        playing: !isPl,
                        action: isPl ? 'pause' : 'play',
                        playerId: pid,
                      },
                    })
                  }
                  onPrev={(pid) =>
                    onUpdatePc({ media: { ...pc.media, action: 'previous', playerId: pid } })
                  }
                  onNext={(pid) =>
                    onUpdatePc({ media: { ...pc.media, action: 'next', playerId: pid } })
                  }
                  onPauseAll={() =>
                    onUpdatePc({
                      media: {
                        ...pc.media,
                        playing: false,
                        action: 'pause_all',
                        players: Array.isArray(pc.media?.players)
                          ? pc.media.players.map((p) => ({ ...p, playing: false }))
                          : pc.media?.players,
                      },
                    })
                  }
                />
                <div className="m2-group" style={{ marginTop: 10 }}>
                {pc.defaultSink?.description && (
                  <div className="m2-row" style={{ fontSize: 12, color: '#5B6270' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                      Output: {pc.defaultSink.description}
                    </span>
                    {Array.isArray(pc.sinks) && pc.sinks.length > 1 && (
                      <AppButton
                        variant="plain"
                        onClick={() => {
                          const idx = pc.sinks.findIndex((s) => s.name === pc.defaultSink.name)
                          const nextSink = pc.sinks[(idx + 1) % pc.sinks.length]
                          if (nextSink?.name) {
                            onUpdatePc({ sink: nextSink.name, defaultSink: nextSink })
                          }
                        }}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#0A5FE0',
                          fontWeight: 600,
                          fontSize: 12,
                          cursor: 'pointer',
                          flex: 'none',
                          marginLeft: 8,
                          padding: 0,
                        }}
                      >
                        Switch ({pc.sinks.length})
                      </AppButton>
                    )}
                  </div>
                )}
                <div className="m2-row">
                  <span className="m2-row-copy">
                    <b>Use phone as speaker</b>
                    <span>Play PC audio on this phone</span>
                  </span>
                  <Phase2Switch
                    label="Use phone as speaker"
                    checked={Boolean(pc.speakerOn)}
                    onToggle={(v) => onUpdatePc({ speakerOn: v })}
                  />
                </div>
                {pc.speakerOn && (
                  <div className="m2-row" style={{ paddingTop: 4, paddingBottom: 8 }}>
                    <AppButton
                      variant="plain"
                      className="m2-pill-btn m2-pill-btn--light"
                      style={{ width: '100%', justifyContent: 'center' }}
                      onClick={() => onUpdatePc({ replaySpeakerAudio: Date.now() })}
                    >
                      Play the sound on the phone again
                    </AppButton>
                  </div>
                )}
                <div className="m2-row">
                  <span className="m2-row-copy">
                    <b>Use phone as microphone</b>
                    <span>Send this phone’s mic to the PC</span>
                  </span>
                  <Phase2Switch
                    label="Use phone as microphone"
                    checked={Boolean(pc.micOn)}
                    onToggle={(v) => onUpdatePc({ micOn: v })}
                  />
                </div>
                <div className="m2-row">
                  <span className="m2-row-copy">
                    <b>Play phone sound on the PC</b>
                    <span>Route notification audio</span>
                  </span>
                  <Phase2Switch
                    label="Play phone sound on the PC"
                    checked={Boolean(pc.playPhoneSoundOnPc)}
                    onToggle={(v) => onUpdatePc({ playPhoneSoundOnPc: v })}
                  />
                </div>
                </div>
              </div>
              </div>
            </div>
          </div>
        </section>
        )}

        {/* Group 4: System and power */}
        {(!pcOffline || !hideOfflineTools) && (
        <section className="m2-accordion" style={offlineGroupStyle}>
          <AppButton
            variant="plain"
            className="m2-accordion-head"
            aria-expanded={!collapsedGroups.system}
            onClick={() => onToggleGroup('system')}
          >
            <span>System and power</span>
            <span
              className={`m2-accordion-chevron${!collapsedGroups.system ? ' is-open' : ''}`}
              aria-hidden="true"
            >
              <ChevronDown size={18} />
            </span>
          </AppButton>
          <div
            className={`m2-accordion-grid${!collapsedGroups.system ? ' is-open' : ''}`}
            aria-hidden={collapsedGroups.system}
            inert={collapsedGroups.system || undefined}
          >
            <div className="m2-accordion-grid-inner">
              <div className="m2-accordion-body">
              <div className="m2-tile-grid-2">
                <div
                  className="m2-tile m2-tile--soft-blue"
                  style={{ minHeight: 44, height: 44, padding: '0 10px', opacity: pc.wifiAvailable === false ? 0.55 : 1 }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
                    <Wifi size={16} /> Wi-Fi
                  </span>
                  <span style={{ transform: 'scale(0.84)', transformOrigin: 'right center', display: 'inline-flex' }}>
                    <Phase2Switch
                      label="PC Wi-Fi"
                      checked={Boolean(pc.wifi)}
                      onToggle={(v) => {
                        if (pc.wifiAvailable === false) {
                          onToast('No Wi-Fi adapter on PC')
                          return
                        }
                        onUpdatePc({ wifi: v })
                      }}
                    />
                  </span>
                </div>
                <div
                  className="m2-tile m2-tile--soft-blue"
                  style={{ minHeight: 44, height: 44, padding: '0 10px', opacity: pc.bluetoothAvailable === false ? 0.55 : 1 }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
                    <Bluetooth size={16} /> Bluetooth
                  </span>
                  <span style={{ transform: 'scale(0.84)', transformOrigin: 'right center', display: 'inline-flex' }}>
                    <Phase2Switch
                      label="PC Bluetooth"
                      checked={Boolean(pc.bluetooth)}
                      onToggle={(v) => {
                        if (pc.bluetoothAvailable === false) {
                          onToast('No Bluetooth adapter on PC')
                          return
                        }
                        onUpdatePc({ bluetooth: v })
                      }}
                    />
                  </span>
                </div>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('recorder')}>
                  <Video size={17} />
                  <span>Record</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile"
                  onClick={() => (onRingPc ? onRingPc() : onToast(`Ringing ${pc.name}…`))}
                >
                  <Radio size={17} />
                  <span>Ring PC</span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-tile m2-tile--danger"
                  onClick={() => (onLockPc ? onLockPc() : onToast(`${pc.name} locked`))}
                >
                  <Lock size={17} />
                  <span>Lock PC</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile m2-tile--danger" onClick={() => onRequestConfirm('sleep')}>
                  <Moon size={17} />
                  <span>Sleep</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile m2-tile--danger" onClick={() => onRequestConfirm('hibernate')}>
                  <RotateCcw size={17} />
                  <span>Hibernate</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile m2-tile--danger" onClick={() => onRequestConfirm('shutdown')}>
                  <Power size={17} />
                  <span>Shut down</span>
                </AppButton>
              </div>
              </div>
            </div>
          </div>
        </section>
        )}

        {/* Bottom links card */}
        <section className="m2-group">
          <div className="m2-row">
            <span className="m2-row-ic"><ShieldCheck size={18} strokeWidth={2} /></span>
            <span className="m2-row-copy">
              <b>Permissions and setup</b>
              <span>{permsSummary.remaining} remaining</span>
            </span>
            <AppButton variant="plain" className="m2-row-action" onClick={onOpenPermissions}>
              Open
            </AppButton>
          </div>
          <div className="m2-row">
            <span className="m2-row-ic"><Clipboard size={18} strokeWidth={2} /></span>
            <span className="m2-row-copy">
              <b>Clipboard history</b>
              <span>Last 50 clips, encrypted</span>
            </span>
            <AppButton variant="plain" className="m2-row-action" onClick={() => onOpenPhase3?.('clipboard')}>
              Show
            </AppButton>
          </div>
          <div className="m2-row">
            <span className="m2-row-ic"><MonitorOff size={18} strokeWidth={2} /></span>
            <span className="m2-row-copy">
              <b>Timeline</b>
              <span>{timelineCount} events</span>
            </span>
            <AppButton variant="plain" className="m2-row-action" onClick={() => onOpenPhase3?.('timeline')}>
              Open
            </AppButton>
          </div>
          <div className="m2-row">
            <span className="m2-row-ic"><Sparkles size={18} strokeWidth={2} /></span>
            <span className="m2-row-copy">
              <b>Features guide</b>
              <span>Every feature and permission</span>
            </span>
            <AppButton variant="plain" className="m2-row-action" onClick={() => onOpenPhase3?.('guide')}>
              Open
            </AppButton>
          </div>
        </section>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 className="m2-section-h2">Transfers</h2>
          <AppButton variant="plain" className="m2-row-action" onClick={() => onOpenPhase3?.('files')}>
            View all
          </AppButton>
        </div>
        <section className="m2-group">
          {displayTransfers.map((tr) => {
            const label = tr.fileName || tr.name
            const sub =
              tr.meta ||
              (tr.status === 'working'
                ? `${tr.progress}%, ${tr.rate || '12 MB/s'}`
                : tr.status === 'offline'
                  ? 'Send when reconnected'
                  : tr.status === 'failed'
                    ? `Failed: ${tr.error}`
                    : tr.direction === 'pc-to-phone'
                      ? 'Received from PC'
                      : 'Sent, verified')
            return (
              <AppButton
                key={tr.id}
                variant="plain"
                className="m2-row"
                style={{ width: '100%', textAlign: 'left' }}
                onClick={() => onOpenPhase3?.('files')}
              >
                <span className="m2-row-ic m2-row-ic--pill">
                  <Upload size={16} strokeWidth={2} />
                </span>
                <span className="m2-row-copy">
                  <b>{label}</b>
                  <span>{sub}</span>
                </span>
                <span style={{ fontSize: 12, color: '#5B6270' }}>{tr.time || (tr.status === 'working' ? `${tr.progress}%` : '')}</span>
              </AppButton>
            )
          })}
        </section>
      </main>
    </div>
  )
}
