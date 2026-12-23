import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { animate, motion, useInView, useMotionValue, useTransform } from 'framer-motion'
import {
  Bell,
  Camera,
  Cast,
  Check,
  ChevronDown,
  Clock,
  Clipboard,
  FolderOpen,
  FolderUp,
  Gamepad2,
  GripVertical,
  HardDrive,
  Image as ImageIcon,
  Laptop,
  Link2,
  Lock,
  MessageSquare,
  Monitor,
  MonitorOff,
  Phone,
  Pin,
  PlusSquare,
  Power,
  QrCode,
  Radio,
  ScanLine,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  SquareCheck,
  Upload,
  Usb,
  Video,
  Wifi,
  Bluetooth,
  Moon,
  RotateCcw,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import NovaMark from '../../components/NovaMark.jsx'
import { MediaConsoleCard } from '../phase4/MediaConsoleCard.jsx'
import { DAY_STRIP, getTaskMetrics } from './phase2Data.js'
import { Phase2Switch } from './Phase2Primitives.jsx'
import { sendNativePhotoToPc } from '../liveBridge.js'
import { M_EASE_CUSTOM } from '../motionTokens.js'

const HOME_SECTION_ORDER_KEY = 'amethyst.home_section_order'
const DEFAULT_HOME_SECTIONS = ['send_to_pc', 'screen', 'transfer', 'sound', 'system', 'utilities']

function loadHomeSectionOrder() {
  try {
    const raw = localStorage.getItem(HOME_SECTION_ORDER_KEY)
    if (!raw) return DEFAULT_HOME_SECTIONS
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_HOME_SECTIONS
    const valid = parsed.filter((id) => DEFAULT_HOME_SECTIONS.includes(id))
    const missing = DEFAULT_HOME_SECTIONS.filter((id) => !valid.includes(id))
    return [...valid, ...missing]
  } catch {
    return DEFAULT_HOME_SECTIONS
  }
}

function saveHomeSectionOrder(order) {
  try {
    localStorage.setItem(HOME_SECTION_ORDER_KEY, JSON.stringify(order))
  } catch {
    // Non-fatal storage failure
  }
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

/* Masked word rise for the greeting, date and section titles. Words slide up
   from behind their own baseline instead of fading in from the side. */
function MaskedWords({ text, delay = 0, reduced = false }) {
  if (reduced) return text
  const words = String(text).split(' ')
  return words.map((word, i) => (
    <span key={`${word}-${i}`} className="m2-word-mask">
      <motion.span
        className="m2-word-rise"
        initial={{ y: '112%' }}
        animate={{ y: '0%' }}
        transition={{ duration: 0.46, ease: M_EASE_CUSTOM, delay: delay + i * 0.045 }}
      >
        {word}
        {i < words.length - 1 ? '\u00A0' : ''}
      </motion.span>
    </span>
  ))
}

function RevealHeading({ children, reduced = false, delay = 0, className = 'm2-section-h2' }) {
  if (reduced) return <h2 className={className}>{children}</h2>
  return (
    <h2 className={className}>
      <span className="m2-word-mask">
        <motion.span
          className="m2-word-rise"
          initial={{ y: '115%' }}
          whileInView={{ y: '0%' }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.42, ease: M_EASE_CUSTOM, delay }}
        >
          {children}
        </motion.span>
      </span>
    </h2>
  )
}

/* Section entrance: settles up once as it enters the viewport. Children with
   .m2-tile / .m2-quick4-card stagger through the CSS child-rise keyframe. */
function RevealSection({ reduced = false, className = '', style, children, delay = 0, as = 'section', ...rest }) {
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, amount: 0.08 })
  const Tag = as
  if (reduced) {
    return (
      <Tag ref={ref} className={className} style={style} {...rest}>
        {children}
      </Tag>
    )
  }
  return (
    <Tag
      ref={ref}
      className={`${className}${className ? ' ' : ''}m2-reveal${inView ? ' is-in' : ''}`}
      style={{ '--reveal-delay': `${delay}ms`, ...style }}
      {...rest}
    >
      {children}
    </Tag>
  )
}

function TaskDial({ done, total, reduced = false }) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0
  const count = useMotionValue(reduced ? done : 0)
  const rounded = useTransform(count, (value) => Math.round(value))

  useEffect(() => {
    if (reduced) {
      count.set(done)
      return undefined
    }
    const controls = animate(count, done, {
      duration: 0.9,
      delay: 0.12,
      ease: M_EASE_CUSTOM,
    })
    return () => controls.stop()
  }, [count, done, reduced])

  return (
    <div
      className="m2-dial"
      role="group"
      aria-label={`${done} of ${total} tasks done today`}
    >
      <svg className="m2-dial-svg" viewBox="0 0 204 204" aria-hidden="true">
        <circle className="m2-dial-track" cx="102" cy="102" r="82" />
        <g transform="rotate(-90 102 102)">
          <motion.circle
            className="m2-dial-progress"
            cx="102"
            cy="102"
            r="82"
            initial={{ pathLength: reduced ? ratio : 0, opacity: reduced ? 1 : 0 }}
            animate={{ pathLength: ratio, opacity: 1 }}
            transition={
              reduced
                ? { duration: 0 }
                : {
                    pathLength: { duration: 0.95, delay: 0.1, ease: M_EASE_CUSTOM },
                    opacity: { duration: 0.2 },
                  }
            }
          />
        </g>
      </svg>
      <div className="m2-dial-center">
        <p className="m2-hero-big m2-hero-big--dial">
          <motion.span className="m2-dial-count">{reduced ? done : rounded}</motion.span>
          <span className="m2-hero-den">/{total}</span>
        </p>
        <p className="m2-hero-sub m2-hero-sub--dial">
          <MaskedWords text="tasks done today" delay={0.42} reduced={reduced} />
        </p>
      </div>
    </div>
  )
}

export default function HomeTab({
  state,
  reducedMotion = false,
  permsSummary,
  transferQueue = [],
  photos = [],
  photosAccess = 'allowed',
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
  onOpenPhotoPermission,
  onOpenPhase3,
  onSendClipboardToPc,
  onQuickSendPhoto,
  onRingPc,
  onLockPc,
  onToast,
}) {
  const { pc, tasks, libraryItems = [], transfers, collapsedGroups } = state
  const { done, total } = getTaskMetrics(tasks)
  const displayTransfers = transferQueue.length > 0 ? transferQueue.slice(0, 3) : transfers
  const recentPhotos = useMemo(() => (Array.isArray(photos) ? photos.slice(0, 4) : []), [photos])
  const { greeting, dateLabel } = formatLiveGreetingAndDate()
  const openTasks = (tasks || []).filter((t) => !t.done).slice(0, 3)
  const latestItem = libraryItems[0] || null
  const [sectionOrder, setSectionOrder] = useState(loadHomeSectionOrder)
  const [dragState, setDragState] = useState(null)
  const sectionRefs = useRef({})
  const dragSessionRef = useRef(null)
  const [confirmPhoto, setConfirmPhoto] = useState(null)
  const [pendingPhoto, setPendingPhoto] = useState(null)
  const [photoSendDoneId, setPhotoSendDoneId] = useState('')
  const photoSendTimerRef = useRef(null)
  const photoDoneTimerRef = useRef(null)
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
    ? { opacity: 0.48, filter: 'grayscale(0.5)', pointerEvents: 'none' }
    : undefined

  useEffect(() => {
    return () => {
      if (photoSendTimerRef.current) clearTimeout(photoSendTimerRef.current)
      if (photoDoneTimerRef.current) clearTimeout(photoDoneTimerRef.current)
    }
  }, [])

  const cancelPendingPhoto = useCallback(() => {
    if (photoSendTimerRef.current) {
      clearTimeout(photoSendTimerRef.current)
      photoSendTimerRef.current = null
    }
    setConfirmPhoto(null)
    setPendingPhoto(null)
  }, [])

  const startPhotoCountdown = useCallback(
    (item) => {
      if (!item) return
      if (photoSendTimerRef.current) clearTimeout(photoSendTimerRef.current)
      if (photoDoneTimerRef.current) clearTimeout(photoDoneTimerRef.current)
      setConfirmPhoto(null)
      setPhotoSendDoneId('')
      setPendingPhoto({ id: item.id, item })
      photoSendTimerRef.current = setTimeout(async () => {
        photoSendTimerRef.current = null
        setPendingPhoto(null)
        setPhotoSendDoneId(item.id)
        try {
          if (onQuickSendPhoto) {
            await onQuickSendPhoto(item)
          } else {
            await sendNativePhotoToPc(item)
          }
        } catch (err) {
          onToast?.({ message: err?.message || 'Could not send photo', tone: 'error' })
          setPhotoSendDoneId('')
          return
        }
        photoDoneTimerRef.current = setTimeout(() => {
          setPhotoSendDoneId('')
          photoDoneTimerRef.current = null
        }, 2500)
      }, 3000)
    },
    [onQuickSendPhoto, onToast]
  )

  const triggerPhotoSend = useCallback((item) => {
    if (!item) return
    if (photoSendTimerRef.current) {
      clearTimeout(photoSendTimerRef.current)
      photoSendTimerRef.current = null
    }
    if (photoDoneTimerRef.current) {
      clearTimeout(photoDoneTimerRef.current)
      photoDoneTimerRef.current = null
    }
    setPendingPhoto(null)
    setPhotoSendDoneId('')
    setConfirmPhoto((prev) => (prev?.id === item.id ? null : item))
  }, [])

  const beginSectionDrag = useCallback((sectionId, event) => {
    event.preventDefault()
    event.stopPropagation()
    const startY = event.clientY
    dragSessionRef.current = {
      id: sectionId,
      lastSwapY: startY,
      startY,
    }
    setDragState({ id: sectionId, offsetY: 0 })

    const onMove = (moveEvent) => {
      const sess = dragSessionRef.current
      if (!sess) return
      const dy = moveEvent.clientY - sess.startY
      setDragState({ id: sess.id, offsetY: dy })

      setSectionOrder((prev) => {
        const curIdx = prev.indexOf(sess.id)
        if (curIdx < 0) return prev
        const y = moveEvent.clientY
        if (curIdx > 0) {
          const prevEl = sectionRefs.current[prev[curIdx - 1]]
          if (prevEl) {
            const rect = prevEl.getBoundingClientRect()
            if (y < rect.top + rect.height * 0.52) {
              const next = [...prev]
              ;[next[curIdx - 1], next[curIdx]] = [next[curIdx], next[curIdx - 1]]
              sess.startY -= rect.height + 12
              return next
            }
          }
        }
        if (curIdx < prev.length - 1) {
          const nextEl = sectionRefs.current[prev[curIdx + 1]]
          if (nextEl) {
            const rect = nextEl.getBoundingClientRect()
            if (y > rect.top + rect.height * 0.48) {
              const next = [...prev]
              ;[next[curIdx + 1], next[curIdx]] = [next[curIdx], next[curIdx + 1]]
              sess.startY += rect.height + 12
              return next
            }
          }
        }
        return prev
      })
    }

    const onEnd = () => {
      dragSessionRef.current = null
      setDragState(null)
      setSectionOrder((latest) => {
        saveHomeSectionOrder(latest)
        return latest
      })
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }, [])

  if (!pc.connected) {
    return (
      <div className="m2-sky m2-sky--sheet" data-screen="main-no-pc">
        <header className="m2-header">
          <div className="m2-header-logo" aria-hidden="true">
            <NovaMark size={22} variant="white" />
          </div>
          <div className="m2-header-text">
            <h1><MaskedWords text={greeting} delay={0.04} reduced={reducedMotion} /></h1>
            <p><MaskedWords text={dateLabel} delay={0.12} reduced={reducedMotion} /></p>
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
          <RevealSection as="div" className="m2-status-card" role="status" reduced={reducedMotion} delay={60}>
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
          </RevealSection>

          <RevealSection as="div" className="m2-tile-grid-4" reduced={reducedMotion} delay={100}>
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
          </RevealSection>

          <RevealHeading reduced={reducedMotion}>Add a PC</RevealHeading>
          <RevealSection as="div" className="m2-group" reduced={reducedMotion} delay={40}>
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
          </RevealSection>

          <RevealHeading reduced={reducedMotion}>Today</RevealHeading>
          <RevealSection as="div" className="m2-group" reduced={reducedMotion} delay={40}>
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
          </RevealSection>

          <RevealHeading reduced={reducedMotion}>Tips</RevealHeading>
          <RevealSection as="div" className="m2-group" reduced={reducedMotion} delay={40}>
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
          </RevealSection>
        </main>
      </div>
    )
  }

  const telemetryParts = [pcOffline ? 'Offline' : 'Connected']
  if (!pcOffline && typeof pc.latencyMs === 'number') telemetryParts.push(`${pc.latencyMs} ms`)
  if (!pcOffline && typeof pc.battery === 'number') telemetryParts.push(`battery ${pc.battery}%`)

  const renderSectionChrome = (sectionId, title, rightSlot = null, onToggle = null, isExpanded = true) => (
    <div className="m2-sec-head">
      <AppButton
        variant="plain"
        className="m2-drag-handle"
        aria-label={`Reorder ${title}`}
        onPointerDown={(e) => beginSectionDrag(sectionId, e)}
      >
        <GripVertical size={16} strokeWidth={2} />
      </AppButton>
      {onToggle ? (
        <AppButton
          variant="plain"
          className="m2-sec-title-btn"
          aria-expanded={isExpanded}
          onClick={onToggle}
        >
          <span>{title}</span>
        </AppButton>
      ) : (
        <span className="m2-sec-title">{title}</span>
      )}
      {rightSlot}
      {onToggle && (
        <AppButton
          variant="plain"
          className="m2-sec-chevron-btn"
          aria-label={isExpanded ? `Collapse ${title}` : `Expand ${title}`}
          onClick={onToggle}
        >
          <span className={`m2-accordion-chevron${isExpanded ? ' is-open' : ''}`} aria-hidden="true">
            <ChevronDown size={18} />
          </span>
        </AppButton>
      )}
    </div>
  )

  const mediaPlayers = Array.isArray(pc.media?.players) ? pc.media.players : []
  const mediaLiveCount = mediaPlayers.filter((p) => p.playing).length

  const renderDraggableCard = (sectionId, content, extraStyle = undefined) => {
    const isDragging = dragState?.id === sectionId
    return (
      <motion.section
        key={sectionId}
        ref={(node) => {
          if (node) sectionRefs.current[sectionId] = node
          else delete sectionRefs.current[sectionId]
        }}
        data-home-section-id={sectionId}
        layout={reducedMotion ? false : 'position'}
        className={`m2-accordion m2-home-card${isDragging ? ' is-dragging' : ''}`}
        style={{
          ...extraStyle,
          ...(isDragging
            ? {
                transform: `translateY(${dragState.offsetY}px) scale(1.014)`,
                zIndex: 30,
                position: 'relative',
              }
            : null),
        }}
      >
        {content}
      </motion.section>
    )
  }

  const sectionContentMap = {
    send_to_pc: (
      <>
        {renderSectionChrome(
          'send_to_pc',
          'Send to PC',
          <AppButton
            variant="plain"
            className="m2-sec-link"
            onClick={() => onOpenPhase3?.('photos')}
          >
            All photos
          </AppButton>
        )}
        <div className="m2-send-photo-grid" role="group" aria-label="Recent phone photos">
          {recentPhotos.length > 0 ? (
            recentPhotos.map((item) => {
              const isSelected =
                confirmPhoto?.id === item.id ||
                pendingPhoto?.id === item.id ||
                photoSendDoneId === item.id
              return (
                <AppButton
                  key={item.id}
                  variant="plain"
                  className={`m2-send-photo-tile${isSelected ? ' is-selected' : ''}`}
                  aria-label={`Send ${item.fileName || 'photo'} to ${pc.name || 'PC'}`}
                  aria-pressed={isSelected}
                  onClick={() => triggerPhotoSend(item)}
                >
                  {item.thumbUrl ? (
                    <img src={item.thumbUrl} alt={item.fileName || 'Photo'} />
                  ) : (
                    <span className="m2-send-photo-fallback">
                      <ImageIcon size={20} strokeWidth={1.8} />
                    </span>
                  )}
                </AppButton>
              )
            })
          ) : (
            [0, 1, 2, 3].map((slotIdx) => (
              <AppButton
                key={`slot-${slotIdx}`}
                variant="plain"
                className="m2-send-photo-tile m2-send-photo-tile--empty"
                aria-label="Open phone photos"
                onClick={() => (onOpenPhotoPermission && photosAccess !== 'allowed' ? onOpenPhotoPermission() : onOpenPhase3?.('photos'))}
              >
                <ImageIcon size={18} strokeWidth={1.7} />
              </AppButton>
            ))
          )}
        </div>

        {(photosAccess === 'denied' || photosAccess === 'unasked' || photosAccess === 'limited') && (
          <div className="m2-send-perm-bar" role="status">
            <span className="m2-send-perm-text">
              {photosAccess === 'limited'
                ? 'Limited photos access · allow all photos in App Settings'
                : 'Allow Photos access to see all recent photos'}
            </span>
            <AppButton
              variant="plain"
              className="m2-send-undo-cancel"
              onClick={() => (onOpenPhotoPermission ? onOpenPhotoPermission() : onOpenPhase3?.('photos'))}
            >
              Allow all
            </AppButton>
          </div>
        )}

        {confirmPhoto && !pendingPhoto && (
          <div className="m2-send-undo-bar" role="status">
            <span className="m2-send-undo-text">
              Send to {pc.name || 'PC'}?
            </span>
            <div className="m2-send-bar-actions">
              <AppButton variant="plain" className="m2-send-undo-cancel" onClick={cancelPendingPhoto}>
                Cancel
              </AppButton>
              <AppButton
                variant="plain"
                className="m2-send-confirm-go"
                onClick={() => startPhotoCountdown(confirmPhoto)}
              >
                Send
              </AppButton>
            </div>
          </div>
        )}

        {pendingPhoto && (
          <div className="m2-send-undo-bar" role="status">
            <span className="m2-send-undo-text">Sending photo to your PC…</span>
            <AppButton variant="plain" className="m2-send-undo-cancel" onClick={cancelPendingPhoto}>
              Cancel
            </AppButton>
          </div>
        )}

        {!confirmPhoto && !pendingPhoto && photoSendDoneId && (
          <div className="m2-send-undo-bar is-sent" role="status">
            <span className="m2-send-undo-text">
              <Check size={14} strokeWidth={2.5} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
              Sent ✓
            </span>
          </div>
        )}

        <div className="m2-send-actions">
          <AppButton variant="plain" className="m2-send-pill m2-send-pill--primary" onClick={() => onOpenPhase3?.('files')}>
            <Send size={15} strokeWidth={2} />
            <span>Send files</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m2-send-pill"
            onClick={() => {
              onSendClipboardToPc?.()
              onOpenPhase3?.('clipboard')
            }}
          >
            <Clipboard size={15} strokeWidth={2} />
            <span>Clipboard</span>
          </AppButton>
          <AppButton variant="plain" className="m2-send-pill" onClick={() => onOpenPhase3?.('shared')}>
            <FolderUp size={15} strokeWidth={2} />
            <span>Synced</span>
          </AppButton>
        </div>
      </>
    ),

    screen: (
      <>
        {renderSectionChrome(
          'screen',
          'Screen, camera and input',
          null,
          () => onToggleGroup('screen'),
          !collapsedGroups.screen
        )}
        <div
          className={`m2-accordion-grid${!collapsedGroups.screen ? ' is-open' : ''}`}
          aria-hidden={collapsedGroups.screen}
          inert={collapsedGroups.screen || undefined}
        >
          <div className="m2-accordion-grid-inner">
            <div className="m2-accordion-body">
              <div className="m2-tile-grid-2">
                <AppButton variant="plain" className="m2-tile m2-tile--primary" onClick={() => onOpenPhase3?.('remote')}>
                  <Monitor size={17} strokeWidth={2} />
                  <span>Control PC</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('deck')}>
                  <Gamepad2 size={17} strokeWidth={2} />
                  <span>Deck</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('desk')}>
                  <Clock size={17} strokeWidth={2} />
                  <span>Desk clock</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('camera', { autoStart: true })}>
                  <Camera size={17} strokeWidth={2} />
                  <span>Webcam</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('mirror')}>
                  <Smartphone size={17} strokeWidth={2} />
                  <span>Mirror phone</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('scanner')}>
                  <ScanLine size={17} strokeWidth={2} />
                  <span>Scan to PC</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('gamepad')}>
                  <Gamepad2 size={17} strokeWidth={2} />
                  <span>Gamepad</span>
                </AppButton>
                <AppButton variant="plain" className="m2-tile" onClick={() => onOpenPhase3?.('banking')}>
                  <ShieldCheck size={17} strokeWidth={2} />
                  <span>Banking pause</span>
                </AppButton>
              </div>
            </div>
          </div>
        </div>
      </>
    ),

    transfer: (
      <>
        {renderSectionChrome(
          'transfer',
          'PC files, messages and calls',
          null,
          () => onToggleGroup('transfer'),
          !collapsedGroups.transfer
        )}
        <div
          className={`m2-accordion-grid${!collapsedGroups.transfer ? ' is-open' : ''}`}
          aria-hidden={collapsedGroups.transfer}
          inert={collapsedGroups.transfer || undefined}
        >
          <div className="m2-accordion-grid-inner">
            <div className="m2-accordion-body">
              <div className="m2-tile-grid-2">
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
      </>
    ),

    sound: (
      <>
        {renderSectionChrome(
          'sound',
          'Now playing',
          mediaPlayers.length > 0 ? (
            <AppButton
              variant="plain"
              className="m2-sec-link"
              disabled={pcOffline || mediaLiveCount === 0}
              onClick={() =>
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
            >
              Pause all
            </AppButton>
          ) : null,
          () => onToggleGroup('sound'),
          !collapsedGroups.sound
        )}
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
                  hideHeader
                  headerLabel="Now playing"
                  pcName={pc.name}
                  pcConnected={pc.connected}
                  media={pc.media}
                  volume={pc.volume}
                  muted={Boolean(pc.muted)}
                  micMuted={Boolean(pc.micMuted)}
                  speakerOn={Boolean(pc.speakerOn)}
                  defaultSource={pc.defaultSource}
                  sources={pc.sources}
                  sourceOutputs={pc.sourceOutputs}
                  showVolume
                  onVolumeInput={(v) => onUpdatePc({ volume: v })}
                  onToggleMute={() => onUpdatePc({ muted: !pc.muted })}
                  onToggleMicMute={() => onUpdatePc({ micMuted: !pc.micMuted })}
                  onToggleSpeaker={(v) => onUpdatePc({ speakerOn: v })}
                  onSelectSource={(source) => {
                    if (!source) return
                    const nextSource = (pc.sources || []).find((s) => s.name === source) || null
                    onUpdatePc({ source, ...(nextSource ? { defaultSource: nextSource } : {}) })
                  }}
                  onSeek={(position, playerId) =>
                    onUpdatePc({
                      media: {
                        ...pc.media,
                        position: Math.max(0, Math.round(position)),
                        positionTs: Date.now() / 1000,
                        seekPosition: Math.max(0, Math.round(position)),
                        playerId: playerId || pc.media?.playerId || null,
                      },
                    })
                  }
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
      </>
    ),

    system: (
      <>
        {renderSectionChrome(
          'system',
          'System and power',
          null,
          () => onToggleGroup('system'),
          !collapsedGroups.system
        )}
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
      </>
    ),

    utilities: (
      <>
        {renderSectionChrome(
          'utilities',
          'Tools and transfers',
          <AppButton variant="plain" className="m2-sec-link" onClick={() => onOpenPhase3?.('files')}>
            View all
          </AppButton>
        )}
        <div className="m2-group" style={{ background: 'transparent', padding: 0, boxShadow: 'none' }}>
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
        </div>
      </>
    ),
  }

  return (
    <div className="m2-sky m2-sky--home" data-screen="main-home">
      <header className="m2-header">
        <div className="m2-header-logo" aria-hidden="true">
          <NovaMark size={22} variant="white" />
        </div>
        <div className="m2-header-text">
          <h1><MaskedWords text={greeting} delay={0.04} reduced={reducedMotion} /></h1>
          <p><MaskedWords text={dateLabel} delay={0.12} reduced={reducedMotion} /></p>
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
        <section aria-label="Today progress" className="m2-hero">
          <div className="m2-day-strip">
            {DAY_STRIP.map((d, i) => {
              const cellStyle = { paddingTop: d.padTop, fontWeight: d.active ? 700 : 400 }
              const cellClass = `m2-day-cell${d.active ? ' is-active' : ''}`
              const content = (
                <>
                  <span>{d.day}</span>
                  <div className="m2-day-num">{d.date}</div>
                </>
              )
              if (reducedMotion) {
                return (
                  <div key={d.day} className={cellClass} style={cellStyle}>
                    {content}
                  </div>
                )
              }
              return (
                <motion.div
                  key={d.day}
                  className={cellClass}
                  style={cellStyle}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.42, ease: M_EASE_CUSTOM, delay: 0.04 + i * 0.038 }}
                >
                  {content}
                </motion.div>
              )
            })}
          </div>
          <TaskDial done={done} total={total} reduced={reducedMotion} />
        </section>

        {pc.sharingScreen && (
          <RevealSection as="div" className="m2-glass-card" reduced={reducedMotion} delay={80}>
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
          </RevealSection>
        )}

        <RevealSection
          as="section"
          className="m2-glass-card m2-pc-status-card"
          reduced={reducedMotion}
          delay={40}
        >
          <span className="m2-row-ic m2-row-ic--pill">
            <Laptop size={18} strokeWidth={2} />
          </span>
          <span className="m2-row-copy">
            <b>{pc.name || 'Desktop PC'}</b>
            <span>{telemetryParts.join(' · ')}</span>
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
        </RevealSection>

        {pcOffline && (
          <div className="m2-offline-toggle-bar">
            <span>PC offline · desktop tools unavailable</span>
            <AppButton
              variant="plain"
              className="m2-offline-toggle-btn"
              onClick={toggleHideOfflineTools}
            >
              {hideOfflineTools ? 'Show offline' : 'Hide offline'}
            </AppButton>
          </div>
        )}

        {sectionOrder.map((sectionId) => {
          const isPcSection = sectionId === 'screen' || sectionId === 'sound' || sectionId === 'system'
          if (isPcSection && pcOffline && hideOfflineTools) return null
          const body = sectionContentMap[sectionId]
          if (!body) return null
          return renderDraggableCard(sectionId, body, isPcSection ? offlineGroupStyle : undefined)
        })}
      </main>
    </div>
  )
}
