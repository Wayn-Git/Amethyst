import { Button as HouseButton, Input as HouseInput } from './components/ui/bento/index.jsx'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, Routes, Route } from 'react-router-dom'
import { Blocks } from 'lucide-react'
import Icon from './components/Icon.jsx'
import BrandMark from './components/BrandMark.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import CommandPalette from './components/CommandPalette.jsx'
import Shortcuts from './components/Shortcuts.jsx'
import SplashScreenWizard from './components/SplashScreenWizard.jsx'
import Sidebar from './components/Sidebar.jsx'
import AppTitleBar from './components/AppTitleBar.jsx'
import PanelResizer from './components/PanelResizer.jsx'
import UserMenu from './components/UserMenu.jsx'
import { AppleErrorBanner } from './components/ui/apple/AppleErrorBanner.jsx'
import ConfirmDialogHost from './components/ui/ConfirmDialog.jsx'
import PairingApprovalModal from './components/PairingApprovalModal.jsx'
import { SkeletonView } from './components/Skeleton.jsx'
import BootScreen from './components/boot/BootScreen.jsx'
import { useApp } from './store.jsx'
import { API_ORIGIN, getApiOrigin, api } from './api.js'
import { chord, isTyping, MOD_LABEL } from './keys.js'
import { byDigit, byId, forRoutes } from './nav.js'
import { COMPONENTS } from './views/registry.js'
import Pair from './views/Pair.jsx'
import RemoteOnly from './views/RemoteOnly.jsx'
import MobilePaired from './mobile/views/MobilePaired.jsx'
import Companion from './mobile/Companion.jsx'
import { getBundle, clearBundle } from './mobile/bundle.js'
import { initShareTarget } from './mobile/shareTarget.js'
import { initShareQueue, subscribeShareQueue } from './mobile/shareQueue.js'
import { paired as isPaired } from './lib/sync/client.js'
import { usePhone } from './hooks/useMediaQuery.js'
import { safeStorage } from './lib/storage.js'
import Chat from './views/Chat.jsx'
import MobileNav from './components/MobileNav.jsx'
import { isNativeMobile, initializeCredentials, storedIdentity, saveIdentity, removeIdentity } from './lib/credentials.js'
import PhoneMirrorWindow from './views/phonehub/PhoneMirrorWindow.jsx'
import { ToastStack } from './components/arc/toast-stack/toast-stack'
import { useLiquidGlassManager } from './lib/liquid-glass/index.jsx'
import MobileOnboarding from './mobile/views/MobileOnboarding.jsx'
import MobileSplash from './mobile/views/MobileSplash.jsx'
import MobileEnterCode from './mobile/views/MobileEnterCode.jsx'
import MobileSkipConfirm from './mobile/views/MobileSkipConfirm.jsx'
import { isReducedMotionActive } from './mobile/motionTokens.js'
import { loadPhase5State } from './mobile/phase5/phase5Data.js'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'

function phonePrefersReducedMotion() {
  let override = 'system'
  try {
    override = loadPhase5State().appearance?.reducedMotion || 'system'
  } catch {}
  return isReducedMotionActive(override)
}

/* The workbench.

   Four columns, each with one job, instead of two columns with four jobs
   between them. The marks on the left are where you can go. The column beside
   them is what you have said. The middle is the thing you are doing. The panel
   on the right is the machinery behind it -- every tool call, every step, every
   number -- which used to be interleaved with the answer in the middle column
   and made a conversation read like a build log.

   The two outer columns collapse independently, so a narrow window loses the
   history before it loses the navigation, and a wide one can show all four. */



/* The daemon's side of the palette and pairing notifications.

   The tray process owns the global hotkey, and a chord pressed while this window
   is behind another one -- or not open at all -- cannot reach the listener
   below. So the daemon does not try to open the palette; it says that it should
   be open, two ways, one per case.

   A window that already exists is listening on the control stream, and the
   palette goes up in the window the user is looking at. When none existed the
   daemon opened this one, and said so in the address instead.

   EventSource reconnects on its own, which is the whole of "reconnect cleanly"
   here: the daemon restarting, or this page outliving it, needs no code. */
function useDaemonSummon(onPairingRequest) {
  const { setOverlay, openChatWithPrompt } = useApp()

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    let stripped = false
    if (params.get('cmd') === 'palette') {
      setOverlay('palette')
      // Strip it: a reload is not a second summons, and the address belongs to
      // the view rather than to how it was opened.
      params.delete('cmd')
      stripped = true
    }
    const promptText = params.get('prompt')
    if (params.has('prompt')) {
      params.delete('prompt')
      stripped = true
    }
    if (stripped) {
      const query = params.toString()
      window.history.replaceState(
        {}, '',
        window.location.pathname + (query ? `?${query}` : '') + window.location.hash,
      )
    }
    if (promptText && promptText.trim()) {
      openChatWithPrompt(promptText)
    }

    if (isNativeMobile() || (typeof document !== 'undefined' && document.documentElement.dataset.native === '1')) {
      return undefined
    }

    const origin = getApiOrigin() || API_ORIGIN
    const streamUrl = origin ? `${origin}/api/control/stream` : '/api/control/stream'
    let stream = null
    let active = true
    let timer = null

    const connect = () => {
      if (!active) return
      try {
        stream = new EventSource(streamUrl)
        stream.onmessage = (e) => {
          if (!active) return
          try {
            const data = JSON.parse(e.data)
            if (data.type === 'palette') {
              if (document.documentElement.dataset.native === '1') {
                return
              }
              setOverlay((prev) => (prev === 'palette' ? null : 'palette'))
              window.focus?.()
            } else if (data.type === 'pairing_request') {
              onPairingRequest?.(data)
              window.focus?.()
            }
          } catch { /* a frame this build does not know about is not an error */ }
        }
        stream.onerror = () => {
          // EventSource will automatically retry connecting
        }
      } catch { /* EventSource constructor failure fallback */ }
    }

    const unsubElectron = window.amethystDesktop?.onPaletteToggle?.((forceOpen) => {
      setOverlay((prev) => (forceOpen ? 'palette' : (prev === 'palette' ? null : 'palette')))
      window.focus?.()
    })

    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', connect, { once: true })
    } else {
      timer = setTimeout(connect, 100)
    }

    return () => {
      active = false
      if (timer) clearTimeout(timer)
      unsubElectron?.()
      window.removeEventListener('DOMContentLoaded', connect)
      if (stream) stream.close()
    }
  }, [setOverlay, openChatWithPrompt, onPairingRequest])

}

/* Every binding in one listener.

   Scattering `keydown` handlers across components is how two of them end up
   owning Escape and neither works reliably. This is the only global listener;
   local ones exist inside a field or an open menu, where they are about that
   field or that menu, and they stop propagation when they act. */
function useGlobalKeys() {
  const {
    view, setView, overlay, setOverlay, chat, conversations, activeId,
    toggleRail, closeRail, compact, railOpen, betaPages,
    toggleTerminal,
  } = useApp()

  const cycleConversation = useCallback((delta) => {
    if (!conversations.length) return
    const at = conversations.findIndex((c) => c.id === activeId)
    const next = conversations[(at + delta + conversations.length) % conversations.length]
    if (next && next.id !== activeId) {
      setView('chat')
      chat.selectConversation?.(next.id)
    }
  }, [conversations, activeId, chat, setView])

  useEffect(() => {
    const onKey = (e) => {
      const combo = chord(e)
      const typing = isTyping(e.target)

      // Escape is shared: whatever is open closes first, and only when nothing
      // is open does it reach the running turn. The drawer sits between them --
      // it covers the page on a phone, so it is "what is open" there too.
      if (combo === 'escape') {
        if (overlay) { e.preventDefault(); setOverlay(null); return }
        if (compact && railOpen) { e.preventDefault(); closeRail(); return }
        if (view === 'chat' && chat.turnRunning) { e.preventDefault(); chat.stop?.(); return }
        return
      }

      if (combo === 'mod+k' || combo === 'mod+space' || combo === 'alt+space') {
        if (overlay !== 'palette') {
          e.preventDefault()
          e.stopPropagation()
          setOverlay('palette')
          return
        } else {
          e.preventDefault()
          e.stopPropagation()
          setOverlay(null)
          return
        }
      }
      if (combo === 'mod+shift+o') { e.preventDefault(); setView('chat'); chat.startFresh?.(); return }
      if (combo === 'mod+l') { e.preventDefault(); setView('chat'); chat.focusComposer?.(); return }
      if (combo === 'mod+/') { e.preventDefault(); setView('chat'); chat.openPlus?.(); return }
      if (combo === 'mod+u') { e.preventDefault(); setView('chat'); chat.attach?.(); return }
      if (combo === 'mod+b') { e.preventDefault(); toggleRail(); return }
      if (combo === 'mod+,') { e.preventDefault(); setView(view === 'settings' ? 'chat' : 'settings'); return }
      if (combo === 'mod+arrowup') { e.preventDefault(); cycleConversation(-1); return }
      if (combo === 'mod+arrowdown') { e.preventDefault(); cycleConversation(1); return }
      if (combo === 'mod+m') { e.preventDefault(); chat.toggleMemory?.(); return }
      if (combo === 'mod+shift+m') { e.preventDefault(); chat.cycleEffort?.(); return }
      if (combo === 'mod+p') { e.preventDefault(); setView('chat'); chat.togglePin?.(); return }
      if (combo === 'f2' && activeId) { e.preventDefault(); setView('chat'); chat.beginRename?.(activeId); return }
      if (combo === 'mod+`' || combo === 'ctrl+`') { e.preventDefault(); toggleTerminal(); return }

      const digit = /^mod\+([1-9])$/.exec(combo)
      if (digit) {
        e.preventDefault()
        const target = byDigit(Number(digit[1]), betaPages)
        if (target) setView(target.id)
        return
      }

      if (!typing && (combo === 'shift+?' || combo === '?')) {
        e.preventDefault()
        setOverlay(overlay === 'shortcuts' ? null : 'shortcuts')
        return
      }
      // Bare `/` from anywhere goes where a skill name is typed.
      if (!typing && combo === '/' && view === 'chat') {
        e.preventDefault()
        chat.focusComposer?.('/')
      }
    }

    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [
    view, setView, overlay, setOverlay, chat, cycleConversation, activeId,
    toggleRail, closeRail, compact, railOpen, betaPages, toggleTerminal,
  ])
}

function useUnhandledRejections() {
  const { toast } = useApp()
  useEffect(() => {
    const onUnhandled = (e) => {
      console.error('Unhandled Promise Rejection:', e.reason)
      toast(`Error: ${e.reason?.message || e.reason || 'An unexpected error occurred'}`, 'bad')
    }
    window.addEventListener('unhandledrejection', onUnhandled)
    return () => window.removeEventListener('unhandledrejection', onUnhandled)
  }, [toast])
}

/* Agent conversation top bar: shown only in Chat/Agent view so active
   conversations keep their title and Pin/Rename/Archive/Delete menu. */
function ChatTopBar() {
  const {
    view, setView, conversations, activeId, newChat, refreshConvs,
    renameConversation, deleteConversation, toast,
  } = useApp()

  const [chatMenuOpen, setChatMenuOpen] = useState(false)
  const [isRenamingTitle, setIsRenamingTitle] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const chatMenuRef = useRef(null)
  const renameInputRef = useRef(null)

  const activeConv = useMemo(
    () => (Array.isArray(conversations) ? conversations.find((c) => c.id === activeId) : null),
    [conversations, activeId],
  )

  useEffect(() => {
    setChatMenuOpen(false)
    setIsRenamingTitle(false)
  }, [activeId, view])

  useEffect(() => {
    if (isRenamingTitle) {
      setTimeout(() => {
        renameInputRef.current?.focus()
        renameInputRef.current?.select()
      }, 0)
    }
  }, [isRenamingTitle])

  const handleTogglePin = useCallback(async () => {
    if (!activeConv?.id) return
    setChatMenuOpen(false)
    try {
      await api.pinConversation(activeConv.id, !activeConv.pinned)
      await refreshConvs()
      toast(activeConv.pinned ? 'Unpinned conversation' : 'Pinned conversation', 'ok')
    } catch (err) {
      toast(err.message || 'Failed to update pin', 'bad')
    }
  }, [activeConv, refreshConvs, toast])

  const handleArchive = useCallback(async () => {
    if (!activeConv?.id) return
    setChatMenuOpen(false)
    try {
      await api.deleteConversation(activeConv.id, true)
      await refreshConvs()
      newChat()
      toast('Conversation archived', 'ok')
    } catch (err) {
      toast(err.message || 'Failed to archive conversation', 'bad')
    }
  }, [activeConv?.id, newChat, refreshConvs, toast])

  const handleDelete = useCallback(async () => {
    if (!activeConv?.id) return
    setChatMenuOpen(false)
    await deleteConversation(activeConv.id)
  }, [activeConv?.id, deleteConversation])

  const startRename = useCallback(() => {
    if (!activeConv?.id) return
    setChatMenuOpen(false)
    setRenameDraft(activeConv.title || '')
    setIsRenamingTitle(true)
  }, [activeConv])

  const commitRename = useCallback(async () => {
    setIsRenamingTitle(false)
    if (!activeConv?.id) return
    const next = renameDraft.trim()
    if (next && next !== activeConv.title) {
      await renameConversation(activeConv.id, next)
    }
  }, [activeConv?.id, activeConv?.title, renameConversation, renameDraft])

  useEffect(() => {
    if (!chatMenuOpen) return
    const onDown = (e) => {
      if (chatMenuRef.current && !chatMenuRef.current.contains(e.target)) {
        setChatMenuOpen(false)
      }
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setChatMenuOpen(false)
        return
      }
      if (isTyping(e)) return
      const k = e.key.toLowerCase()
      if (k === 'p') { e.preventDefault(); handleTogglePin() }
      else if (k === 'r') { e.preventDefault(); startRename() }
      else if (k === 'a') { e.preventDefault(); handleArchive() }
      else if (k === 'd') { e.preventDefault(); handleDelete() }
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [chatMenuOpen, handleArchive, handleDelete, handleTogglePin, startRename])

  if (view !== 'chat') return null

  return (
    <header className="wb-bar">
      <div className="wb-bar-left">
        <div className="wb-chat-menu-wrap" ref={chatMenuRef}>
          {isRenamingTitle ? (
            <HouseInput
              ref={renameInputRef}
              type="text"
              className="wb-chat-rename-input"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename()
                else if (e.key === 'Escape') setIsRenamingTitle(false)
              }}
              aria-label="Rename conversation"
            />
          ) : (
            <div className="wb-chat-title-group">
              <HouseButton
                type="button"
                className="wb-chat-title-name"
                onClick={() => (activeConv ? startRename() : newChat())}
                title={activeConv ? 'Click to rename conversation' : 'New chat'}
              >
                <span className="wb-chat-title-text">
                  {activeConv?.title || 'New chat'}
                </span>
              </HouseButton>
              {activeConv && (
                <HouseButton
                  type="button"
                  className={`wb-chat-menu-trigger${chatMenuOpen ? ' is-open' : ''}`}
                  onClick={() => setChatMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={chatMenuOpen}
                  aria-label="Conversation options"
                  title="Conversation options"
                >
                  <Icon name="down" size={12} />
                </HouseButton>
              )}
            </div>
          )}

          {chatMenuOpen && activeConv && (
            <div className="wb-chat-menu" role="menu">
              <HouseButton type="button" className="wb-chat-menu-item" onClick={handleTogglePin} role="menuitem">
                <Icon name="pin" size={14} />
                <span>{activeConv.pinned ? 'Unpin' : 'Pin'}</span>
                <kbd className="wb-chat-menu-kbd">P</kbd>
              </HouseButton>
              <HouseButton type="button" className="wb-chat-menu-item" onClick={startRename} role="menuitem">
                <Icon name="edit" size={14} />
                <span>Rename</span>
                <kbd className="wb-chat-menu-kbd">R</kbd>
              </HouseButton>
              <HouseButton
                type="button"
                className="wb-chat-menu-item"
                onClick={() => { setChatMenuOpen(false); newChat() }}
                role="menuitem"
              >
                <Icon name="plus" size={14} />
                <span>New chat</span>
                <kbd className="wb-chat-menu-kbd">{MOD_LABEL}+⇧+O</kbd>
              </HouseButton>
              <div className="wb-chat-menu-sep" />
              <HouseButton type="button" className="wb-chat-menu-item" onClick={handleArchive} role="menuitem">
                <Icon name="tray" size={14} />
                <span>Archive</span>
                <kbd className="wb-chat-menu-kbd">A</kbd>
              </HouseButton>
              <HouseButton type="button" className="wb-chat-menu-item wb-chat-menu-item--danger" onClick={handleDelete} role="menuitem">
                <Icon name="trash" size={14} />
                <span>Delete</span>
                <kbd className="wb-chat-menu-kbd">D</kbd>
              </HouseButton>
            </div>
          )}
        </div>
      </div>

      <div className="wb-bar-actions">
        <HouseButton
          type="button"
          className={`wb-bar-skills-btn${view === 'capabilities' ? ' is-active' : ''}`}
          onClick={() => setView('capabilities')}
          title={`Skills & connectors — ${MOD_LABEL}+4`}
        >
          <Blocks size={15} strokeWidth={1.8} />
          <span>Skills &amp; connectors</span>
        </HouseButton>
      </div>
    </header>
  )
}

/* The drawer's backdrop.
 *
 * It is a button rather than a div because tapping it is the ordinary way out
 * of the drawer on a touch device, and an interactive element that only a
 * pointer can reach is exactly the thing this pass exists to remove. */
function RailScrim({ onClose }) {
  return (
    <HouseButton
      type="button"
      className="rail-scrim"
      aria-label="Close navigation"
      onClick={onClose}
    />
  )
}


/* The escape hatch, and why it is sticky.

   Somebody with a big phone, or a tablet this query does catch, may genuinely
   want the workbench -- and having made that choice once, they should not have
   to make it again on every load. It lives in localStorage rather than the URL
   so it survives the app navigating, and it is readable as a URL parameter so
   it can be sent to somebody who is stuck. */
const DESKTOP_KEY = 'amethyst.ui.forceDesktop'

function wantsDesktop() {
  try {
    if (new URLSearchParams(window.location.search).get('desktop') === '1') {
      safeStorage.setItem(DESKTOP_KEY, '1')
      return true
    }
  } catch { /* no URL to read; the stored answer below still stands */ }
  return safeStorage.getItem(DESKTOP_KEY) === '1'
}

/* What a phone actually gets: pairing, or the remote control, and nothing else.

   Not the workbench with things hidden. Every other page in this application
   opens by fetching from a backend the phone may not be able to reach, and the
   ones it can reach are laid out for a screen it does not have. */
/* The phone keeps one flow visible at a time. Forward moves push in from the
   right; back moves pull the previous screen back over the current one. */
const flowSpring = { type: 'spring', stiffness: 340, damping: 36, mass: 0.95 }
const flowExitSpring = { type: 'spring', stiffness: 320, damping: 40, mass: 0.9 }
const flowVariants = {
  enter: (dir) => ({ x: dir > 0 ? '100%' : '-100%', opacity: 1, zIndex: 2 }),
  center: { x: 0, opacity: 1, zIndex: 2, transition: flowSpring },
  exit: (dir) => ({ x: dir > 0 ? '-26%' : '26%', opacity: 0.55, zIndex: 1, transition: flowExitSpring }),
}

const flowPageStyle = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  overflow: 'hidden',
  backfaceVisibility: 'hidden',
}

function PhoneApp({ paired, onPaired, onDesktop }) {
  const [bundle, setBundle] = useState(null)
  const [loading, setLoading] = useState(true)
  const [booting, setBooting] = useState(true)
  const [showSplash, setShowSplash] = useState(true)
  const isDeepLink =
    typeof window !== 'undefined' &&
    Boolean(paired || safeStorage.getItem('amethyst.onboarding_seen') === '1' || window.location.search.includes('share')) &&
    /^\/(home|today|library|ask|tasks|search|confirm|pc|notifications|messages|calls|contacts|recorder|timeline|guide|desk|settings|help|permissions)(\/|$)/.test(
      window.location.pathname
    )
  const [flow, setFlow] = useState(() => {
    if (paired || isDeepLink) return 'companion'
    if (safeStorage.getItem('amethyst.onboarding_seen')) return 'companion'
    return 'onboarding'
  })
  const [direction, setDirection] = useState(1)
  const reduceMotion = phonePrefersReducedMotion()

  /* The boot animation is a fixed, short reveal, not a spinner: the flows mount
     underneath it immediately so their data is already moving when it opens. */
  useEffect(() => {
    const timer = setTimeout(() => setBooting(false), reduceMotion ? 450 : 1200)
    return () => clearTimeout(timer)
  }, [reduceMotion])

  useEffect(() => {
    if (booting) return undefined
    /* Hand the system-bar icons back just as the bloom reaches the top and
       bottom edges; holding them white any longer puts white glyphs on the
       light onboarding surface. */
    const bars = setTimeout(() => {
      try { window.AndroidBridge?.onSplashFinished?.() } catch {}
    }, reduceMotion ? 0 : 480)
    const drop = setTimeout(() => {
      setShowSplash(false)
    }, reduceMotion ? 0 : 720)
    return () => {
      clearTimeout(bars)
      clearTimeout(drop)
    }
  }, [booting, reduceMotion])

  const checkBundle = useCallback(async () => {
    try {
      const b = await getBundle()
      setBundle(b)
      if (b?.device_id) {
        const id = storedIdentity()
        const matchedHost = b.hosts?.[0] || safeStorage.getItem('amethyst.pc_host') || ''
        const apiPort = b.api_port || 8000
        const computedHost = matchedHost ? (matchedHost.startsWith('http') ? matchedHost : `http://${matchedHost}:${apiPort}`) : ''
        if (!id?.deviceId || !id?.hostUrl || id.hostUrl.includes('localhost')) {
          try {
            await saveIdentity({
              deviceId: b.device_id,
              token: b.token || id?.token || 'tok_' + b.device_id,
              hostUrl: computedHost || (id?.hostUrl && !id.hostUrl.includes('localhost') ? id.hostUrl : ''),
              name: 'Paired Phone',
              permissions: { library: true, agent: true, terminal: true, pc: true },
            })
          } catch {}
        }
      }
      return b
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    const hasNativeToken = () => Boolean(storedIdentity()?.token)

    if (paired || isDeepLink || hasNativeToken()) {
      setFlow('companion')
      checkBundle()
      return () => { active = false }
    }

    if (safeStorage.getItem('amethyst.onboarding_seen')) {
      setFlow('companion')
      checkBundle()
      return () => { active = false }
    }

    Promise.resolve(initializeCredentials())
      .catch(() => null)
      .then(() => {
        if (!active) return null
        if (hasNativeToken()) {
          setFlow('companion')
          checkBundle()
          return null
        }
        return checkBundle().then((b) => {
          if (!active) return
          if (b) {
            setFlow('companion')
          } else {
            setFlow('onboarding')
          }
        })
      })

    return () => { active = false }
  }, [checkBundle, paired, isDeepLink])

  useEffect(() => {
    initShareTarget()
    const stopQueue = initShareQueue()
    return () => {
      stopQueue?.()
    }
  }, [])

  const handlePaired = async () => {
    await checkBundle()
    safeStorage.setItem('amethyst.onboarding_seen', '1')
    try {
      const id = storedIdentity()
      const { groupKey } = await import('./lib/sync/keystore.js')
      const key = await groupKey()
      if (id?.deviceId && key) {
        const { migrateLocalRecordsToPaired } = await import('./mobile/storage.js')
        await migrateLocalRecordsToPaired(id.deviceId, key)
      }
    } catch (err) {
      console.warn('[PhoneApp] Migration failed:', err)
    }
    onPaired?.(true)
    setDirection(1)
    setFlow('companion')
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="phone-flow" style={{ position: 'relative', width: '100%', height: '100dvh', overflow: 'hidden', background: '#F3F5F9' }}>
      <AnimatePresence mode="sync" custom={direction} initial={false}>
        {flow === 'onboarding' && (
          <motion.div
            key="onboarding"
            custom={direction}
            variants={flowVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={flowPageStyle}
          >
            <MobileOnboarding
              direction={direction}
              onComplete={handlePaired}
              onPaired={handlePaired}
              onGetStarted={() => {
                setDirection(1)
                setFlow('pair')
              }}
              onHaveCode={() => {
                setDirection(1)
                setFlow('code')
              }}
            />
          </motion.div>
        )}

        {flow === 'pair' && (
          <motion.div
            key="pair"
            custom={direction}
            variants={flowVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={flowPageStyle}
          >
            <MobileOnboarding
              direction={direction}
              initialStep="pair"
              onComplete={handlePaired}
              onPaired={handlePaired}
              onCancel={() => {
                setDirection(-1)
                setFlow('companion')
              }}
            />
          </motion.div>
        )}

        {flow === 'code' && (
          <motion.div
            key="code"
            custom={direction}
            variants={flowVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={flowPageStyle}
          >
            <MobileEnterCode
              direction={direction}
              onPaired={handlePaired}
              onBack={() => {
                setDirection(-1)
                setFlow('pair')
              }}
              onSkip={() => {
                safeStorage.setItem('amethyst.onboarding_seen', '1')
                setDirection(1)
                setFlow('sure')
              }}
              onScanCode={() => {
                setDirection(-1)
                setFlow('pair')
              }}
            />
          </motion.div>
        )}

        {flow === 'sure' && (
          <motion.div
            key="sure"
            custom={direction}
            variants={flowVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={flowPageStyle}
          >
            <MobileSkipConfirm
              direction={direction}
              onConnect={() => {
                setDirection(-1)
                setFlow('pair')
              }}
              onSkip={() => {
                safeStorage.setItem('amethyst.onboarding_seen', '1')
                setDirection(1)
                setFlow('companion')
              }}
            />
          </motion.div>
        )}

        {flow === 'companion' && (
          <motion.div
            key="companion"
            custom={direction}
            variants={flowVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={flowPageStyle}
          >
            <ErrorBoundary>
              <Companion
                onOpenPairing={(mode) => {
                  setDirection(1)
                  setFlow(mode === 'code' ? 'code' : 'pair')
                }}
                onUnpair={async () => {
                  await clearBundle()
                  await removeIdentity()
                  safeStorage.removeItem('amethyst.onboarding_seen')
                  safeStorage.removeItem('amethyst.pc_host')
                  try {
                    if (window.location.pathname !== '/') {
                      window.history.replaceState({}, '', '/')
                    }
                  } catch {}
                  setBundle(null)
                  onPaired?.(false)
                  setDirection(-1)
                  setFlow('onboarding')
                }}
              />
            </ErrorBoundary>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSplash && (
          <MobileSplash
            key="splash"
            blooming={!booting}
            onSkip={() => setBooting(false)}
          />
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  )
}

export default function App() {
  const {
    view, setView, server, retryServer, compact, railOpen, closeRail, panel, panelWidth, panelExpanded,
    betaPages, openChatWithPrompt, sidebar, setSidebar, glassMaterial,
  } = useApp()

  useLiquidGlassManager(glassMaterial)

  const [authError, setAuthError] = useState(null)

  /* The boot scene lifts out on its own once the backend answers: the tide
     floods the frame, the word rail lands on "Ready", and only then does the
     workbench replace it. Without this hold the scene vanished on the same
     frame the phase flipped, which cut the last step off mid-rise. */
  const [bootSettled, setBootSettled] = useState(() => server.phase === 'ready')
  useEffect(() => {
    if (server.phase !== 'ready') {
      setBootSettled(false)
      return undefined
    }
    if (bootSettled) return undefined
    const timer = setTimeout(() => setBootSettled(true), 1600)
    return () => clearTimeout(timer)
  }, [server.phase, bootSettled])

  useEffect(() => {
    const handleAuthExpired = (e) => {
      setAuthError(e.detail || { service: 'google_drive' })
    }
    window.addEventListener('amethyst:auth-expired', handleAuthExpired)
    return () => window.removeEventListener('amethyst:auth-expired', handleAuthExpired)
  }, [])

  const prevViewRef = useRef(null)
  const prevSidebarExpandedRef = useRef(null)

  useEffect(() => {
    const isIsolatedView = view === 'settings' || view === 'library' || view === 'today'
    const wasIsolatedView = prevViewRef.current === 'settings' || prevViewRef.current === 'library' || prevViewRef.current === 'today'

    if (isIsolatedView) {
      if (!wasIsolatedView) {
        prevSidebarExpandedRef.current = sidebar
        if (sidebar) {
          setSidebar(false)
        }
      }
    } else if (wasIsolatedView) {
      if (prevSidebarExpandedRef.current) {
        setSidebar(true)
      }
      prevSidebarExpandedRef.current = null
    }
    prevViewRef.current = view
  }, [view, sidebar, setSidebar])

  // Whether this browser belongs to a machine, and whether somebody has said
  // they want to set that up. Held here rather than read on every render
  // because `isPaired` touches localStorage, and because pairing has to move
  // this screen on without a reload.
  const [paired, setPaired] = useState(() => isPaired() || Boolean(storedIdentity()?.token))
  const [remoteFirst, setRemoteFirst] = useState(false)

  useEffect(() => {
    let active = true
    Promise.resolve(initializeCredentials())
      .then((id) => {
        if (!active) return
        if (id?.token || isPaired()) setPaired(true)
      })
      .catch(() => {})
    return () => { active = false }
  }, [])

  // Whether this is a handheld, and whether somebody on one has asked for the
  // workbench anyway. See `usePhone` for why this is a media query rather than
  // a user-agent test, and `DESKTOP_KEY` for why the override is sticky.
  const phoneViewport = usePhone()
  const phone = isNativeMobile() || phoneViewport
  const [forceDesktop, setForceDesktop] = useState(wantsDesktop)

  useEffect(() => {
    // `prompt` is what makes "Ask AMETHYST" work from the native spotlight. That
    // bar is a separate window with its own React tree, so the Chat component
    // it would have handed the question to does not exist in it -- the ask was
    // dropped on the floor and the main window opened on an empty composer.
    window.__amethyst_navigate = (pathOrId, prompt) => {
      const id = pathOrId.replace(/^\//, '')
      if (prompt) {
        openChatWithPrompt(prompt)
        return
      }
      setView(id || 'chat')
    }

    const unsubElectron = window.amethystDesktop?.onNavigate?.(({ viewId, prompt }) => {
      const id = (viewId || '').replace(/^\//, '')
      if (prompt) {
        openChatWithPrompt(prompt)
      } else {
        setView(id || 'chat')
      }
    })

    return () => {
      delete window.__amethyst_navigate
      unsubElectron?.()
    }
  }, [setView, openChatWithPrompt])

  // Beta pages are not routed while they are switched off, so their addresses
  // fall through to the redirect below rather than rendering a page the rail
  // and the palette both say does not exist.
  const routed = useMemo(() => forRoutes(betaPages), [betaPages])
  useGlobalKeys()

  const [pendingPairing, setPendingPairing] = useState(null)
  const dismissedPairings = useRef(new Set())

  const playPairingChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      const now = ctx.currentTime

      const osc1 = ctx.createOscillator()
      const gain1 = ctx.createGain()
      osc1.type = 'sine'
      osc1.frequency.setValueAtTime(587.33, now) // D5
      gain1.gain.setValueAtTime(0.12, now)
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3)
      osc1.connect(gain1)
      gain1.connect(ctx.destination)
      osc1.start(now)
      osc1.stop(now + 0.3)

      const osc2 = ctx.createOscillator()
      const gain2 = ctx.createGain()
      osc2.type = 'sine'
      osc2.frequency.setValueAtTime(880, now + 0.12) // A5
      gain2.gain.setValueAtTime(0.15, now + 0.12)
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45)
      osc2.connect(gain2)
      gain2.connect(ctx.destination)
      osc2.start(now + 0.12)
      osc2.stop(now + 0.45)
    } catch {}
  }, [])

  const handlePairingRequest = useCallback((req) => {
    if (req?.request_id && dismissedPairings.current.has(req.request_id)) return
    setPendingPairing(req)
    playPairingChime()
    window.focus?.()
  }, [playPairingChime])
  useDaemonSummon(handlePairingRequest)

  useEffect(() => {
    let active = true
    const check = () => {
      if (document.hidden && !pendingPairing) return
      api.pendingDevices()
        .then((res) => {
          if (!active) return
          const pendingList = res?.pending || []
          const next = pendingList.find((p) => !dismissedPairings.current.has(p.request_id))
          if (next) {
            setPendingPairing((curr) => {
              if (curr?.request_id === next.request_id) return curr
              playPairingChime()
              return next
            })
          } else {
            setPendingPairing((curr) => {
              if (!curr?.request_id) return null
              const stillPending = pendingList.some((p) => p.request_id === curr.request_id)
              return stillPending ? curr : null
            })
          }
        })
        .catch(() => {})
    }

    check()
    window.addEventListener('focus', check)

    // Only poll when a pairing is active on screen to detect remote acceptance/dismissal.
    // When idle, do not poll periodically at all (real-time SSE push handles arrivals).
    const timer = pendingPairing ? setInterval(check, 4000) : null
    return () => {
      active = false
      window.removeEventListener('focus', check)
      if (timer) clearInterval(timer)
    }
  }, [playPairingChime, pendingPairing])

  const stageRef = useRef(null)

  /* The tab reports where you are. It used to say the same eleven words on
     every page, which makes a row of pinned tabs unreadable and a browser's
     history search useless. */
  useEffect(() => {
    const here = byId(view)
    document.title = here && here.id !== 'chat'
      ? `${here.label} · AMETHYST`
      : 'AMETHYST · personal operating system'
  }, [view])

  // Nothing is mounted until the backend answers. Every view here opens by
  // fetching, so mounting them against a container that is still booting draws
  // a page of failures and then leaves it there -- a deploy that looks broken
  // for the fifty seconds it takes to start. The frame says what is happening
  // instead, and the views mount into real data.
  //
  // Except on a device that has no backend to wait for. A phone loads this app
  // from wherever it is hosted and the machine is at home behind a router, so
  // "the API did not answer" is not a fault there -- it is the normal state,
  // and the workbench below is the wrong thing to show even if it could load.
  //
  // This used to fall through to the boot screen regardless, which meant a
  // phone waited ninety seconds for a server that was never going to answer and
  // then sat on an error, with the pairing controls stranded inside a Settings
  // page it could not reach. The device that most needed to pair was the one
  // that could not.
  // `verified` rather than `phase` alone: 'ready' is optimistic until a ping has
  // actually answered, and a paired phone must not be shown the workbench for
  // the length of that guess.
  // A phone gets the remote control, whether or not a backend answers.
  //
  // This used to be decided by reachability alone -- "the API did not respond,
  // so this must be a phone" -- which is true of a phone out in the world and
  // false of one on the same network as the machine. On a home network the
  // server answers, `server.verified` goes true, and the branch below handed a
  // four-column desktop workbench to a 390px screen: a rail, a transcript
  // column, a stage and a resizable panel, none of which fit and none of which
  // are what somebody holding a phone came for.
  //
  const approvalModal = pendingPairing ? (
    <PairingApprovalModal
      request={pendingPairing}
      onDismiss={() => {
        if (pendingPairing?.request_id) {
          dismissedPairings.current.add(pendingPairing.request_id)
        }
        setPendingPairing(null)
      }}
      onResolved={() => {
        if (pendingPairing?.request_id) {
          dismissedPairings.current.add(pendingPairing.request_id)
        }
        setPendingPairing(null)
      }}
    />
  ) : null

  const isMirrorWindow = typeof window !== 'undefined' && (
    new URLSearchParams(window.location.search).get('phoneMirror') === '1'
  )

  if (isMirrorWindow) {
    return <PhoneMirrorWindow />
  }

  // Any device opening a pairing invite (URL with #s=, #pair, or /pair) gets
  // the Pair view immediately instead of routing to workbench or 404.
  const isPairIntent = typeof window !== 'undefined' && (
    window.location.pathname === '/pair' ||
    (window.location.hash || '').includes('s=') ||
    (window.location.hash || '').startsWith('#pair')
  )

  if (isPairIntent && !paired) {
    return (
      <>
        <Pair
          onPaired={() => setPaired(true)}
          onDesktop={() => {
            safeStorage.setItem(DESKTOP_KEY, '1')
            setForceDesktop(true)
          }}
        />
        {approvalModal}
      </>
    )
  }

  // Form factor is the honest question, because it is the one whose answer
  // decides which interface is wanted. Reachability decides something else --
  // whether the pairing screen can offer a shortcut -- and is still read below.
  if (isNativeMobile() || (phone && !forceDesktop)) {
    return (
      <>
        <PhoneApp
          paired={paired}
          onPaired={(next = true) => setPaired(Boolean(next))}
          onDesktop={() => {
            safeStorage.setItem(DESKTOP_KEY, '1')
            setForceDesktop(true)
          }}
        />
        {approvalModal}
      </>
    )
  }

  if (!bootSettled) {
    if (server.phase !== 'ready') {
      if (paired) return <><RemoteOnly />{approvalModal}</>
      // Show BootScreen on Desktop when amethyst serve is stopped unless the user
      // explicitly asks to pair remotely or is on a handheld viewport.
      if (remoteFirst || (server.phase === 'down' && phone)) {
        return (
          <>
            <Pair
              onPaired={() => setPaired(true)}
              onBack={remoteFirst ? () => setRemoteFirst(false) : undefined}
              onSkip={() => {
                safeStorage.setItem(DESKTOP_KEY, '1')
                setForceDesktop(true)
                setRemoteFirst(false)
              }}
            />
            {approvalModal}
          </>
        )
      }
    }
    return (
      <>
        <BootScreen
          server={server}
          onRetry={retryServer}
          onRemote={() => setRemoteFirst(true)}
        />
        {approvalModal}
      </>
    )
  }

  const isChat = view === 'chat'
  const drawerOpen = compact && railOpen

  return (
    <div className="app-window-root">
      <AppTitleBar />
      <AppleErrorBanner
        visible={Boolean(authError)}
        service={authError?.service || 'google_drive'}
        email={authError?.email || ''}
        onReauth={async () => {
          if (authError?.service === 'google_drive') {
            await api.connectorsAuthorize?.('googledrive')
          }
          setAuthError(null)
        }}
        onDismiss={() => setAuthError(null)}
      />
      <div
        className={
          `wb app${compact ? ' app--compact wb--compact' : ''}`
          + `${drawerOpen ? ' app--drawer wb--drawer' : ''}`
          + `${railOpen ? '' : ' wb--rail-hidden'}`
          + `${panel ? '' : ' wb--panel-hidden'}`
          + `${panel && panelExpanded ? ' wb--panel-full' : ''}`
        }
      >
        <Sidebar />
        {drawerOpen && <RailScrim onClose={closeRail} />}
        {/* `inert` is what keeps a screen reader and the Tab key out of the page
            the drawer is covering. Without it the drawer looks modal and behaves
            like a decoration. */}
        {/* A real boolean: React 19 reflects `inert` from one, and an empty
            string is treated as false, which quietly left the page behind the
            drawer fully tabbable. */}
        <div className="wb-main stage" ref={stageRef} inert={drawerOpen}>
          <ChatTopBar />
          {/* Chat stays mounted, outside <Routes>: unmounting it mid-turn
              would drop the stream. */}
          <main className={`main${isChat ? '' : ' main--hidden'}`}>
            <ErrorBoundary><Chat /></ErrorBoundary>
          </main>
          {!isChat && (
            <main className="main view-swap" key={view}>
              <ErrorBoundary>
                {/* The skeleton stands in for the chunk arriving, which on a
                    local server is one frame and on a slow connection is the
                    difference between a blank stage and a page loading. */}
                <Suspense fallback={<SkeletonView rows={5} aside={view === 'tasks' || view === 'mail'} />}>
                  <Routes>
                    {routed.map((v) => {
                      const Comp = COMPONENTS[v.id]
                      return <Route key={v.id} path={v.path} element={<Comp />} />
                    })}
                    <Route path="*" element={<Navigate to="/today" replace />} />
                  </Routes>
                </Suspense>
              </ErrorBoundary>
            </main>
          )}
          <MobileNav />
        </div>
        {/* The panel is a slot rather than a component: whichever view is open
            fills it through a portal, and it collapses on its own when nothing
            has anything to put there. */}
        {view !== 'settings' && (
        <aside
          className={`wb-panel${compact && panel ? ' wb-panel--mobile-sheet' : ''}`}
          id="wb-panel"
          aria-label="Run detail"
          inert={drawerOpen}
          style={{ '--panel-w': compact ? '100%' : `${panelWidth}px` }}
        >
          {compact && panel && (
            <div className="wb-panel-mobile-header">
              <span className="wb-panel-mobile-title">Details & Context</span>
              <HouseButton
                type="button"
                className="wb-panel-mobile-close"
                onClick={togglePanel}
                aria-label="Close details panel"
              >
                <Icon name="x" size={16} />
              </HouseButton>
            </div>
          )}
          <PanelResizer />
        </aside>
        )}
        <CommandPalette />
        <Shortcuts />
        
        <SplashScreenWizard />
        <ConfirmDialogHost />
        {approvalModal}
        <ToastStack position="bottom-right" />
      </div>
    </div>
  )
}
