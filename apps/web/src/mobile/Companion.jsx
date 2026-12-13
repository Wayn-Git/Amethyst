import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App } from '@capacitor/app'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { BookOpen, CheckCircle2, Home, Plus, Sparkles } from 'lucide-react'
import AppButton from '../components/ui/AppButton.jsx'
import { consumePendingTab } from './tabNav.js'
import { loadOnboardingState, saveOnboardingState } from './onboarding/onboardingState.js'
import OnbPermissions from './onboarding/OnbPermissions.jsx'
import OnbGemini from './onboarding/OnbGemini.jsx'
import { getSecureKey, removeSecureKey } from './secureStorage.js'
import {
  ASK_MODELS,
  getPermissionsSummary,
  loadPhase2State,
  savePhase2State,
} from './phase2/phase2Data.js'
import HomeTab from './phase2/HomeTab.jsx'
import LibraryTab from './phase2/LibraryTab.jsx'
import AskTab from './phase2/AskTab.jsx'
import TasksTab from './phase2/TasksTab.jsx'
import ConfirmScreen from './phase2/ConfirmScreen.jsx'
import SearchScreen from './phase2/SearchScreen.jsx'
import ItemDetailScreen from './phase2/ItemDetailScreen.jsx'
import NewCollectionSheet from './phase2/NewCollectionSheet.jsx'
import AddTaskSheet from './phase2/AddTaskSheet.jsx'
import './phase2/phase2.css'
import './phase3/phase3.css'
import './phase4/phase4.css'
import './phase5/phase5.css'
import './phase5/mobileMotion.css'
import {
  getPushPageVariants,
  getTabSlideVariants,
  isReducedMotionActive,
  M_SPRING_PILL,
  triggerHaptic,
} from './motionTokens.js'
import {
  applyAppearanceToDocument,
  DEFAULT_ACCOUNTS_PROVIDERS,
  loadPhase5State,
  savePhase5State,
} from './phase5/phase5Data.js'
import { Phase5ToastHost } from './phase5/Phase5ToastHost.jsx'
import SettingsScreen from './phase5/SettingsScreen.jsx'
import DoctorScreen from './phase5/DoctorScreen.jsx'
import NotificationsScreen from './phase5/NotificationsScreen.jsx'
import StatesArticleScreen from './phase5/StatesArticleScreen.jsx'
import ShortcutsScreen from './phase5/ShortcutsScreen.jsx'
import AccountSettingsScreen from './phase5/AccountSettingsScreen.jsx'
import LibrarySettingsScreen from './phase5/LibrarySettingsScreen.jsx'
import TasksSettingsScreen from './phase5/TasksSettingsScreen.jsx'
import PairedPcSettingsScreen from './phase5/PairedPcSettingsScreen.jsx'
import AppearanceSettingsScreen from './phase5/AppearanceSettingsScreen.jsx'
import { HelpHubScreen, UsbHelpScreen } from './phase5/HelpHubScreen.jsx'
import {
  getDeckForPc,
  loadPhase4State,
  PHASE4_MAX_APP_WINDOWS,
  resetDeckGroup,
  resolveCommandOutcome,
  savePhase4State,
} from './phase4/phase4Data.js'
import { CameraScreen } from './phase4/CameraScreen.jsx'
import { ScannerScreen } from './phase4/ScannerScreen.jsx'
import { MirrorScreen } from './phase4/MirrorScreen.jsx'
import { RemoteScreen } from './phase4/RemoteScreen.jsx'
import { AirMouseScreen } from './phase4/AirMouseScreen.jsx'
import { PresentScreen } from './phase4/PresentScreen.jsx'
import { PCScreen } from './phase4/PCScreen.jsx'
import { DeckScreen } from './phase4/DeckScreen.jsx'
import { EditDeckScreen } from './phase4/EditDeckScreen.jsx'
import { GamepadScreen } from './phase4/GamepadScreen.jsx'
import { DeskScreen } from './phase4/DeskScreen.jsx'
import { BankingScreen } from './phase4/BankingScreen.jsx'
import { AppsScreen } from './phase4/AppsScreen.jsx'
import {
  appendClip,
  createTimelineEvent,
  formatTimer,
  loadEncryptedClips,
  loadPhase3State,
  persistEncryptedClips,
  savePhase3State,
} from './phase3/phase3Data.js'
import {
  cancel as cancelTransfer,
  drainOfflineQueue,
  enqueue as enqueueTransfer,
  getTransferSummary,
  loadTransferQueue,
  pause as pauseTransfer,
  resume as resumeTransfer,
  retry as retryTransfer,
  saveTransferQueue,
  tickTransfer,
} from './phase3/transferEngine.js'
import DisconnectedScreen from './phase3/DisconnectedScreen.jsx'
import ClipboardScreen from './phase3/ClipboardScreen.jsx'
import FilesScreen from './phase3/FilesScreen.jsx'
import FilesPCScreen from './phase3/FilesPCScreen.jsx'
import NearbyScreen from './phase3/NearbyScreen.jsx'
import PhotosScreen from './phase3/PhotosScreen.jsx'
import AlertsScreen from './phase3/AlertsScreen.jsx'
import MessagesScreen from './phase3/MessagesScreen.jsx'
import ChatScreen from './phase3/ChatScreen.jsx'
import CallsScreen from './phase3/CallsScreen.jsx'
import ContactsScreen from './phase3/ContactsScreen.jsx'
import DialScreen from './phase3/DialScreen.jsx'
import RecorderScreen from './phase3/RecorderScreen.jsx'
import TimelineScreen from './phase3/TimelineScreen.jsx'
import GuideScreen from './phase3/GuideScreen.jsx'

const TABS = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'library', label: 'Library', Icon: BookOpen },
  { id: 'ask', label: 'Ask', Icon: Sparkles },
  { id: 'tasks', label: 'Tasks', Icon: CheckCircle2 },
]

const VALID_CONFIRM_ACTIONS = new Set([
  'shutdown',
  'sleep',
  'hibernate',
  'restart',
  'disconnect',
  'clear-clipboard',
  'clear-timeline',
  'discard-recording',
  'end-mirror-recording',
  'end-present',
  'reset-deck',
  'unpair-pc',
  'clear-library-cache',
  'disconnect-todo',
  'remove-provider-key',
])

const OVERLAY_URL_MAP = {
  disconnected: '/pc/disconnected',
  clipboard: '/pc/clipboard',
  files: '/pc/files',
  'files-pc': '/pc/files/pc',
  nearby: '/pc/nearby',
  photos: '/pc/photos',
  alerts: '/notifications',
  messages: '/messages',
  calls: '/calls',
  contacts: '/contacts',
  dial: '/calls/dial',
  recorder: '/recorder',
  timeline: '/timeline',
  guide: '/guide',
  search: '/search',
  camera: '/pc/camera',
  scanner: '/pc/scanner',
  mirror: '/pc/mirror',
  remote: '/pc/remote',
  'air-mouse': '/pc/remote/air-mouse',
  present: '/pc/remote/present',
  'pc-screen': '/pc/screen',
  deck: '/pc/deck',
  'deck-apps': '/pc/deck/apps',
  'deck-stream': '/pc/deck/stream',
  'deck-system': '/pc/deck/system',
  'edit-deck': '/pc/deck/edit',
  gamepad: '/pc/gamepad',
  desk: '/desk',
  banking: '/settings/banking',
  apps: '/pc/apps',
  settings: '/settings',
  doctor: '/settings/doctor',
  'settings-notifications': '/settings/notifications',
  'settings-shortcuts': '/settings/shortcuts',
  'settings-account': '/settings/account',
  'settings-library': '/settings/library',
  'settings-tasks': '/settings/tasks',
  'settings-pc': '/settings/pc',
  'settings-appearance': '/settings/appearance',
  'help-hub': '/help',
  'help-states': '/help/states',
  'help-usb': '/help/usb',
  permissions: '/permissions',
}

function resolveInitialRoute() {
  if (typeof window === 'undefined') return { tab: 'home', stack: [] }
  const path = (window.location.pathname || '/').toLowerCase()
  if (path === '/home/no-pc') return { tab: 'home', stack: [], forceNoPc: true }
  if (path === '/library' || path.startsWith('/library/')) {
    return { tab: 'library', stack: [] }
  }
  if (path === '/ask' || path.startsWith('/ask/')) {
    return { tab: 'ask', stack: [] }
  }
  if (path === '/tasks' || path.startsWith('/tasks/')) {
    return { tab: 'tasks', stack: [] }
  }
  if (path === '/search') {
    return { tab: 'home', stack: [{ type: 'search' }] }
  }
  if (path === '/pc/disconnected') return { tab: 'home', stack: [{ type: 'disconnected' }] }
  if (path === '/pc/clipboard') return { tab: 'home', stack: [{ type: 'clipboard' }] }
  if (path === '/pc/files/pc') return { tab: 'home', stack: [{ type: 'files' }, { type: 'files-pc' }] }
  if (path === '/pc/files') return { tab: 'home', stack: [{ type: 'files' }] }
  if (path === '/pc/nearby') return { tab: 'home', stack: [{ type: 'files' }, { type: 'nearby' }] }
  if (path === '/pc/photos') return { tab: 'home', stack: [{ type: 'photos' }] }
  if (path === '/notifications') return { tab: 'home', stack: [{ type: 'alerts' }] }
  if (path === '/messages') return { tab: 'home', stack: [{ type: 'messages' }] }
  if (path.startsWith('/messages/')) {
    const id = window.location.pathname.split('/').filter(Boolean)[1] || 'conv-asha'
    return { tab: 'home', stack: [{ type: 'messages' }, { type: 'chat', conversationId: id }] }
  }
  if (path === '/calls/dial') return { tab: 'home', stack: [{ type: 'calls' }, { type: 'dial' }] }
  if (path === '/calls') return { tab: 'home', stack: [{ type: 'calls' }] }
  if (path === '/contacts') return { tab: 'home', stack: [{ type: 'messages' }, { type: 'contacts' }] }
  if (path === '/recorder') return { tab: 'home', stack: [{ type: 'recorder' }] }
  if (path === '/timeline') return { tab: 'home', stack: [{ type: 'timeline' }] }
  if (path === '/guide') return { tab: 'home', stack: [{ type: 'guide' }] }
  if (path === '/pc/camera') return { tab: 'home', stack: [{ type: 'camera' }] }
  if (path === '/pc/scanner') return { tab: 'home', stack: [{ type: 'camera' }, { type: 'scanner' }] }
  if (path === '/pc/mirror') return { tab: 'home', stack: [{ type: 'mirror' }] }
  if (path === '/pc/remote/air-mouse') return { tab: 'home', stack: [{ type: 'remote' }, { type: 'air-mouse' }] }
  if (path === '/pc/remote/present') return { tab: 'home', stack: [{ type: 'remote' }, { type: 'present' }] }
  if (path === '/pc/remote') return { tab: 'home', stack: [{ type: 'remote' }] }
  if (path === '/pc/screen') return { tab: 'home', stack: [{ type: 'pc-screen' }] }
  if (path === '/pc/deck/edit') return { tab: 'home', stack: [{ type: 'deck' }, { type: 'edit-deck', group: 'main' }] }
  if (path === '/pc/deck/apps') return { tab: 'home', stack: [{ type: 'deck-apps' }] }
  if (path === '/pc/deck/stream') return { tab: 'home', stack: [{ type: 'deck-stream' }] }
  if (path === '/pc/deck/system') return { tab: 'home', stack: [{ type: 'deck-system' }] }
  if (path === '/pc/deck') return { tab: 'home', stack: [{ type: 'deck' }] }
  if (path === '/pc/gamepad') return { tab: 'home', stack: [{ type: 'gamepad' }] }
  if (path === '/desk') return { tab: 'home', stack: [{ type: 'desk' }] }
  if (path === '/settings/banking') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'banking' }] }
  if (path === '/settings/doctor') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'doctor' }] }
  if (path === '/settings/notifications') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'settings-notifications' }] }
  if (path === '/settings/shortcuts') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'settings-shortcuts' }] }
  if (path === '/settings/account') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'settings-account' }] }
  if (path === '/settings/library') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'settings-library' }] }
  if (path === '/settings/tasks') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'settings-tasks' }] }
  if (path === '/settings/pc') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'settings-pc' }] }
  if (path === '/settings/appearance') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'settings-appearance' }] }
  if (path === '/settings') return { tab: 'home', stack: [{ type: 'settings' }] }
  if (path === '/help/states') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'help-hub' }, { type: 'help-states' }] }
  if (path === '/help/usb') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'doctor' }, { type: 'help-usb' }] }
  if (path === '/help') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'help-hub' }] }
  if (path === '/permissions') return { tab: 'home', stack: [{ type: 'settings' }, { type: 'permissions' }] }
  if (path === '/pc/apps') return { tab: 'home', stack: [{ type: 'apps' }] }
  if (path.startsWith('/confirm')) {
    const seg = path.split('/').filter(Boolean)[1] || 'shutdown'
    return {
      tab: 'home',
      stack: [
        {
          type: 'confirm',
          action: VALID_CONFIRM_ACTIONS.has(seg) ? seg : 'shutdown',
        },
      ],
    }
  }
  return { tab: 'home', stack: [] }
}

function mapLegacyTab(raw) {
  if (raw === 'today' || raw === 'devices' || raw === 'home') return 'home'
  if (raw === 'agent' || raw === 'ask') return 'ask'
  if (raw === 'library') return 'library'
  if (raw === 'tasks') return 'tasks'
  return null
}

export default function Companion({ onUnpair, onOpenPairing }) {
  const initialRoute = useMemo(() => resolveInitialRoute(), [])
  const [tab, setTab] = useState(initialRoute.tab)
  const [tabDir, setTabDir] = useState(1)
  const [noPcPreview, setNoPcPreview] = useState(Boolean(initialRoute.forceNoPc))
  const [overlayStack, setOverlayStack] = useState(initialRoute.stack)
  const overlay = overlayStack[overlayStack.length - 1] || null
  const [state, setState] = useState(() => loadPhase2State())
  const [phase3, setPhase3] = useState(() => loadPhase3State(state.pc?.name || 'cavelinux'))
  const [phase4, setPhase4] = useState(() => loadPhase4State())
  const [phase5, setPhase5] = useState(() => loadPhase5State())
  const [transferQueue, setTransferQueue] = useState(() => loadTransferQueue(state.pc?.name || 'cavelinux'))
  const [onboardingState, setOnboardingState] = useState(() => loadOnboardingState())
  const [toast, setToast] = useState(null)
  const [networkOnline, setNetworkOnline] = useState(() =>
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true
  )
  const [providersMeta, setProvidersMeta] = useState({ summary: 'Gemini, Composio, models', hasError: false })

  const commitPhase4 = useCallback((updater) => {
    setPhase4((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      savePhase4State(next)
      return next
    })
  }, [])

  const commitPhase5 = useCallback((updater) => {
    setPhase5((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      savePhase5State(next)
      return next
    })
  }, [])

  const syncRoutePath = useCallback((nextOverlay, activeTab) => {
    try {
      if (typeof window === 'undefined' || !window.history?.replaceState) return
      let targetPath = `/${activeTab}`
      if (nextOverlay) {
        if (nextOverlay.type === 'chat') targetPath = `/messages/${nextOverlay.conversationId}`
        else if (OVERLAY_URL_MAP[nextOverlay.type]) targetPath = OVERLAY_URL_MAP[nextOverlay.type]
      }
      window.history.replaceState(null, '', targetPath)
    } catch {
      // Ignore history restrictions in embedded webviews
    }
  }, [])

  const setOverlay = useCallback(
    (next) => {
      setOverlayStack((prev) => {
        const resolved = typeof next === 'function' ? next(prev[prev.length - 1] || null) : next
        const nextStack = resolved ? [resolved] : []
        syncRoutePath(resolved || null, tab)
        return nextStack
      })
    },
    [syncRoutePath, tab]
  )

  const pushOverlay = useCallback(
    (next) => {
      setOverlayStack((prev) => {
        const nextStack = [...prev, next]
        syncRoutePath(next, tab)
        return nextStack
      })
    },
    [syncRoutePath, tab]
  )

  const replaceOverlay = useCallback(
    (next) => {
      setOverlayStack((prev) => {
        const nextStack = prev.length > 0 ? [...prev.slice(0, -1), next] : [next]
        syncRoutePath(next, tab)
        return nextStack
      })
    },
    [syncRoutePath, tab]
  )

  const popOverlay = useCallback(() => {
    setOverlayStack((prev) => {
      const nextStack = prev.slice(0, -1)
      syncRoutePath(nextStack[nextStack.length - 1] || null, tab)
      return nextStack
    })
  }, [syncRoutePath, tab])

  const lastToastRef = useRef({ eventId: null, ts: 0 })
  const shellRef = useRef(null)
  const scrollPositionsRef = useRef({})

  // Live appearance propagation (text size + reduced motion override)
  useEffect(() => {
    applyAppearanceToDocument(phase5.appearance)
  }, [phase5.appearance])

  // Network online/offline listeners
  useEffect(() => {
    const onOnline = () => setNetworkOnline(true)
    const onOffline = () => setNetworkOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  // Compute real configured provider summary from secure keystore
  const refreshProviderSummary = useCallback(async () => {
    const connected = []
    let hasError = false
    for (const p of DEFAULT_ACCOUNTS_PROVIDERS) {
      try {
        const val = (await getSecureKey(p.secretKey)) || ''
        if (val) {
          if (val.toLowerCase().includes('reject') || val.toLowerCase().includes('invalid')) {
            hasError = true
          } else {
            connected.push(p.name)
          }
        }
      } catch {
        // Ignore keystore read errors
      }
    }
    setProvidersMeta({
      summary: connected.length > 0 ? `${connected.join(', ')}` : 'No keys yet',
      hasError,
    })
  }, [])

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => {
      if (active) refreshProviderSummary()
    })
    return () => {
      active = false
    }
  }, [refreshProviderSummary])

  const reducedMotion = isReducedMotionActive(phase5.appearance?.reducedMotion || 'system')
  const motionConfigMode =
    phase5.appearance?.reducedMotion === 'on'
      ? 'always'
      : phase5.appearance?.reducedMotion === 'off'
        ? 'never'
        : 'user'

  const permsSummary = useMemo(() => {
    const perms = onboardingState.permissions || []
    return {
      ...getPermissionsSummary(),
      permissions: perms,
      remaining: perms.filter((p) => p.state !== 'allowed').length,
      todoConnected: Boolean(onboardingState.todoConnected),
      geminiConfigured: Boolean(onboardingState.geminiConfigured),
    }
  }, [onboardingState])

  const commitState = useCallback((updater) => {
    setState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      savePhase2State(next)
      return next
    })
  }, [])

  const commitPhase3 = useCallback((updater) => {
    setPhase3((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      savePhase3State(next)
      return next
    })
  }, [])

  const commitTransfers = useCallback((updater) => {
    setTransferQueue((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      saveTransferQueue(next)
      return next
    })
  }, [])

  const pcNameForTimeline = state.pc.name || 'cavelinux'
  const pushTimeline = useCallback(
    (evtInput) => {
      const ev = createTimelineEvent({ ...evtInput, device: pcNameForTimeline })
      if (!ev) return
      commitPhase3((prev) => ({
        ...prev,
        timeline: [ev, ...prev.timeline],
      }))
    },
    [commitPhase3, pcNameForTimeline]
  )

  useEffect(() => {
    let active = true
    loadEncryptedClips().then((encrypted) => {
      if (active && Array.isArray(encrypted) && encrypted.length > 0) {
        commitPhase3((prev) => ({ ...prev, clips: encrypted }))
      }
    })
    return () => {
      active = false
    }
  }, [commitPhase3])

  const showToast = useCallback((arg, actionLabel, onAction) => {
    const payload =
      typeof arg === 'object' && arg !== null
        ? arg
        : { message: String(arg || ''), actionLabel, onAction }
    if (!payload.message) return
    const now = Date.now()
    const dedupId = payload.eventId || null
    if (dedupId && lastToastRef.current.eventId === dedupId && now - lastToastRef.current.ts < 2000) {
      lastToastRef.current.ts = now
      setToast((prev) => ({
        ...payload,
        id: prev?.id || `toast-${now}`,
      }))
      return
    }
    lastToastRef.current = { eventId: dedupId, ts: now }
    setToast({
      ...payload,
      id: `toast-${now}-${Math.random().toString(36).slice(2, 6)}`,
    })
  }, [])

  // Preserve scroll position when moving between tabs
  const saveCurrentTabScroll = useCallback((tabKey) => {
    const scroller = shellRef.current?.querySelector('.m2-scroll')
    if (scroller) scrollPositionsRef.current[tabKey] = scroller.scrollTop
  }, [])

  const switchTab = useCallback(
    (nextTab) => {
      if (!nextTab) return
      const curIdx = TABS.findIndex((t) => t.id === tab)
      const nextIdx = TABS.findIndex((t) => t.id === nextTab)
      if (curIdx !== -1 && nextIdx !== -1 && curIdx !== nextIdx) {
        setTabDir(nextIdx > curIdx ? 1 : -1)
        triggerHaptic('selection')
      }
      saveCurrentTabScroll(tab)
      setOverlay(null)
      setToast(null)
      setTab(nextTab)
      try {
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(null, '', `/${nextTab}`)
        }
      } catch {
        // Ignore history restrictions in embedded webviews
      }
    },
    [tab, saveCurrentTabScroll, setOverlay]
  )

  // Restore scroll position after the switched tab mounts
  useEffect(() => {
    const savedY = scrollPositionsRef.current[tab]
    if (!savedY) return undefined
    const raf = requestAnimationFrame(() => {
      const scroller = shellRef.current?.querySelector('.m2-scroll')
      if (scroller) scroller.scrollTop = savedY
    })
    return () => cancelAnimationFrame(raf)
  }, [tab])

  // Honor pending & live tab switch events from tabNav.js
  useEffect(() => {
    const applySwitch = (detail) => {
      const rawTab = typeof detail === 'string' ? detail : detail?.tab
      const target = mapLegacyTab(rawTab)
      if (!target) return
      const openItemId = detail?.openItemId || detail?.options?.openItemId || null
      saveCurrentTabScroll(tab)
      setTab(target)
      if (target === 'library' && openItemId) {
        setOverlay({ type: 'item', itemId: String(openItemId) })
      } else {
        setOverlay(null)
      }
    }

    const pending = consumePendingTab()
    if (pending) applySwitch(pending)

    const onEvent = (e) => {
      consumePendingTab()
      applySwitch(e.detail)
    }
    window.addEventListener('amethyst:switch_tab', onEvent)
    return () => window.removeEventListener('amethyst:switch_tab', onEvent)
  }, [tab, saveCurrentTabScroll, setOverlay])

  // Android hardware back handler
  const navRef = useRef({ tab, overlay })
  useEffect(() => {
    navRef.current = { tab, overlay }
  }, [tab, overlay])

  useEffect(() => {
    let handle
    App.addListener('backButton', () => {
      const cur = navRef.current
      if (cur.overlay) {
        popOverlay()
      } else if (cur.tab !== 'home') {
        switchTab('home')
      } else {
        App.minimizeApp().catch(() => App.exitApp?.())
      }
    })
      .then((h) => {
        handle = h
      })
      .catch(() => {})

    return () => {
      handle?.remove?.()
    }
  }, [switchTab, popOverlay])

  const handleUpdatePc = useCallback(
    (patch) => {
      if (patch?.connected === true) setNoPcPreview(false)
      if (patch?.connected === false) setNoPcPreview(false)
      commitState((prev) => ({
        ...prev,
        pc: { ...prev.pc, ...patch },
      }))
    },
    [commitState]
  )

  const handleToggleGroup = useCallback(
    (key) => {
      commitState((prev) => ({
        ...prev,
        collapsedGroups: {
          ...prev.collapsedGroups,
          [key]: !prev.collapsedGroups[key],
        },
      }))
    },
    [commitState]
  )

  const handleConfirmAction = useCallback(
    (actionId) => {
      const pcName = state.pc.name || 'cavelinux'
      popOverlay()
      if (actionId === 'disconnect') {
        handleUpdatePc({ connected: false, sharingScreen: false })
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'disconnected' },
        }))
        showToast(`Disconnected from ${pcName}`)
      } else if (actionId === 'shutdown') {
        handleUpdatePc({ connected: false, sharingScreen: false })
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'disconnected' },
        }))
        showToast(`Sent shut down to ${pcName}`)
      } else if (actionId === 'sleep') {
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'asleep' },
        }))
        showToast(`Putting ${pcName} to sleep…`)
      } else if (actionId === 'hibernate') {
        showToast(`Hibernating ${pcName}…`)
      } else if (actionId === 'restart') {
        showToast(`Restarting ${pcName}…`)
      } else if (actionId === 'clear-clipboard') {
        commitPhase3((prev) => ({ ...prev, clips: [] }))
        persistEncryptedClips([])
        showToast('Clipboard history cleared')
      } else if (actionId === 'clear-timeline') {
        commitPhase3((prev) => ({ ...prev, timeline: [] }))
        showToast('Timeline cleared (files kept)')
      } else if (actionId === 'discard-recording') {
        commitPhase3((prev) => ({
          ...prev,
          recorder: { ...prev.recorder, status: 'idle', elapsedSec: 0, markers: [] },
        }))
        showToast('Recording discarded')
      } else if (actionId === 'end-mirror-recording') {
        const sec = Math.max(1, phase4.mirror?.recordingSec || 1)
        const fileName = `Screen-recording-${new Date().toISOString().slice(11, 16).replace(':', '')}.mp4`
        commitTransfers((prev) =>
          enqueueTransfer(
            prev,
            [
              {
                fileName,
                mime: 'video/mp4',
                kind: 'video',
                size: sec * 180000,
                direction: 'phone-to-pc',
                source: 'Screen mirror',
                target: pcName,
              },
            ],
            { pcConnected: state.pc.connected }
          ).queue
        )
        commitPhase4((prev) => ({
          ...prev,
          mirror: { ...prev.mirror, recording: false, recordingSec: 0, live: false, darkenScreen: false },
        }))
        handleUpdatePc({ sharingScreen: false })
        showToast(`Mirroring stopped and ${fileName} queued for ${pcName}`)
      } else if (actionId === 'end-present') {
        commitPhase4((prev) => ({
          ...prev,
          remote: { ...prev.remote, laserOn: false, blackScreen: false, presentRunning: false },
        }))
        popOverlay()
        showToast('Presentation ended')
      } else if (actionId === 'reset-deck') {
        const group = overlay?.meta?.group || 'main'
        const pcId = state.pc.id || state.pc.name || 'default'
        commitPhase4((prev) => ({
          ...prev,
          deckByPc: resetDeckGroup(prev.deckByPc, pcId, group),
        }))
        showToast(`Reset ${group} deck group to default`)
      } else if (actionId === 'unpair-pc') {
        handleUpdatePc({ connected: false, sharingScreen: false })
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'disconnected' },
        }))
        setOverlay(null)
        showToast(`Unpaired ${pcName}`)
      } else if (actionId === 'clear-library-cache') {
        commitPhase5((prev) => ({
          ...prev,
          libraryPrefs: { ...prev.libraryPrefs, extraCacheBytes: 0, cacheClearedAt: Date.now() },
        }))
        showToast({ message: 'Cleared thumbnail cache (saved items kept)', tone: 'success' })
      } else if (actionId === 'disconnect-todo') {
        setOnboardingState((prev) => {
          const next = { ...prev, todoConnected: false }
          saveOnboardingState(next)
          return next
        })
        showToast('Disconnected Microsoft To Do (local tasks kept)')
      } else if (actionId === 'remove-provider-key') {
        const keyName = overlay?.meta?.secretKey
        const provName = overlay?.meta?.providerName || 'Provider'
        const onDone = overlay?.meta?.onDone
        if (keyName) {
          removeSecureKey(keyName)
            .then(() => {
              refreshProviderSummary()
              if (typeof onDone === 'function') onDone()
            })
            .catch(() => {})
        }
        showToast(`${provName} key removed`)
      }
    },
    [state.pc.name, state.pc.id, state.pc.connected, phase4.mirror?.recordingSec, overlay?.meta?.group, overlay?.meta?.secretKey, overlay?.meta?.providerName, overlay?.meta?.onDone, handleUpdatePc, commitPhase3, commitPhase4, commitPhase5, commitTransfers, popOverlay, setOverlay, refreshProviderSummary, showToast]
  )

  // Live transfer queue progression (<= 2 updates/sec, deterministic)
  const workingJobId = useMemo(
    () => (state.pc.connected ? transferQueue.find((j) => j.status === 'working')?.id || null : null),
    [state.pc.connected, transferQueue]
  )

  useEffect(() => {
    if (!workingJobId) return undefined
    const id = setInterval(() => {
      commitTransfers((prev) => {
        const { queue: next, completedJob } = tickTransfer(prev, workingJobId, 350 * 1024)
        if (completedJob) {
          pushTimeline({
            type: 'files',
            icon: completedJob.kind === 'image' ? 'img' : 'file',
            title: completedJob.fileName,
            detail:
              completedJob.direction === 'pc-to-phone'
                ? 'Received from PC'
                : `Sent to ${completedJob.target}`,
            refId: completedJob.id,
          })
          showToast(`${completedJob.fileName} verified`)
        }
        return next
      })
    }, 550)
    return () => clearInterval(id)
  }, [workingJobId, commitTransfers, pushTimeline, showToast])

  // Live active call timer (1/sec while ongoing & unheld)
  const callRunning = Boolean(
    phase3.activeCall && phase3.activeCall.state === 'ongoing' && !phase3.activeCall.held
  )
  useEffect(() => {
    if (!callRunning) return undefined
    const id = setInterval(() => {
      commitPhase3((prev) => {
        if (!prev.activeCall || prev.activeCall.state !== 'ongoing' || prev.activeCall.held) return prev
        return {
          ...prev,
          activeCall: { ...prev.activeCall, elapsedSec: prev.activeCall.elapsedSec + 1 },
        }
      })
    }, 1000)
    return () => clearInterval(id)
  }, [callRunning, commitPhase3])

  // Live voice recorder timer (1/sec while recording)
  const isRecording = phase3.recorder?.status === 'recording'
  useEffect(() => {
    if (!isRecording) return undefined
    const id = setInterval(() => {
      commitPhase3((prev) => {
        if (prev.recorder?.status !== 'recording') return prev
        return {
          ...prev,
          recorder: { ...prev.recorder, elapsedSec: prev.recorder.elapsedSec + 1 },
        }
      })
    }, 1000)
    return () => clearInterval(id)
  }, [isRecording, commitPhase3])

  const permStateFor = useCallback(
    (key) => (onboardingState.permissions || []).find((p) => p.key === key)?.state || 'unasked',
    [onboardingState.permissions]
  )

  const handleOpenPhase3 = useCallback(
    (type, extra = {}) => {
      if (type === 'files-pc' || type === 'nearby') {
        setOverlayStack([{ type: 'files' }, { type, ...extra }])
        syncRoutePath({ type, ...extra }, tab)
        return
      }
      if (type === 'dial') {
        setOverlayStack([{ type: 'calls' }, { type: 'dial', ...extra }])
        syncRoutePath({ type: 'dial', ...extra }, tab)
        return
      }
      if (type === 'scanner') {
        setOverlayStack([{ type: 'camera' }, { type: 'scanner', ...extra }])
        syncRoutePath({ type: 'scanner', ...extra }, tab)
        return
      }
      if (type === 'air-mouse' || type === 'present') {
        setOverlayStack([{ type: 'remote' }, { type, ...extra }])
        syncRoutePath({ type, ...extra }, tab)
        return
      }
      if (type === 'edit-deck') {
        pushOverlay({ type: 'edit-deck', ...extra })
        return
      }
      if (
        type === 'doctor' ||
        type === 'settings-notifications' ||
        type === 'settings-shortcuts' ||
        type === 'settings-account' ||
        type === 'settings-library' ||
        type === 'settings-tasks' ||
        type === 'settings-pc' ||
        type === 'settings-appearance' ||
        type === 'help-hub' ||
        type === 'help-states' ||
        type === 'help-usb' ||
        type === 'permissions'
      ) {
        pushOverlay({ type, ...extra })
        return
      }
      setOverlay({ type, ...extra })
    },
    [setOverlay, pushOverlay, syncRoutePath, tab]
  )

  const handleToggleTask = useCallback(
    (taskId) => {
      const current = state.tasks.find((t) => t.id === taskId)
      if (!current) return
      const nextDone = !current.done
      commitState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, done: nextDone } : t)),
      }))
      showToast(nextDone ? 'Task completed' : 'Task reopened', 'Undo', () => {
        commitState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, done: current.done } : t)),
        }))
      })
    },
    [state.tasks, commitState, showToast]
  )

  const handleSaveTask = useCallback(
    (draft) => {
      const newTask = {
        id: `task-${Date.now()}`,
        title: draft.title,
        note: draft.note,
        dueLabel: draft.dueLabel,
        bucket: draft.bucket,
        priority: draft.priority,
        list: draft.list,
        done: false,
        kind: 'doc',
      }
      commitState((prev) => ({
        ...prev,
        tasks: [newTask, ...prev.tasks],
      }))
      setOverlay(null)
      setTab('tasks')
      showToast(`Added "${draft.title}"`)
    },
    [commitState, setOverlay, showToast]
  )

  const handleCreateCollection = useCallback(
    ({ name, color, icon }) => {
      const nextCol = {
        id: `col-${Date.now()}`,
        name,
        count: 0,
        color,
        icon,
      }
      commitState((prev) => ({
        ...prev,
        collections: [nextCol, ...prev.collections],
      }))
      setOverlay(null)
      showToast(`Created "${name}"`)
    },
    [commitState, setOverlay, showToast]
  )

  const handleToggleSaved = useCallback(
    (itemId) => {
      commitState((prev) => ({
        ...prev,
        libraryItems: prev.libraryItems.map((it) =>
          it.id === itemId ? { ...it, saved: !it.saved } : it
        ),
      }))
    },
    [commitState]
  )

  const handleToggleItemCollection = useCallback(
    (itemId, colId) => {
      commitState((prev) => {
        const target = prev.libraryItems.find((it) => it.id === itemId)
        const alreadyIn = Boolean(target && (target.collections || []).includes(colId))
        return {
          ...prev,
          libraryItems: prev.libraryItems.map((it) => {
            if (it.id !== itemId) return it
            const cols = new Set(it.collections || [])
            if (alreadyIn) cols.delete(colId)
            else cols.add(colId)
            return { ...it, collections: Array.from(cols) }
          }),
          collections: prev.collections.map((c) => {
            if (c.id !== colId) return c
            return { ...c, count: Math.max(0, c.count + (alreadyIn ? -1 : 1)) }
          }),
        }
      })
    },
    [commitState]
  )

  const handleUpsertChat = useCallback(
    (chat) => {
      commitState((prev) => {
        const exists = prev.chats.some((c) => c.id === chat.id)
        return {
          ...prev,
          chats: exists
            ? prev.chats.map((c) => (c.id === chat.id ? chat : c))
            : [chat, ...prev.chats],
        }
      })
    },
    [commitState]
  )

  const handleDeleteChat = useCallback(
    (chatId) => {
      commitState((prev) => ({
        ...prev,
        chats: prev.chats.filter((c) => c.id !== chatId),
      }))
    },
    [commitState]
  )

  const handleOpenPairing = useCallback(
    (mode) => {
      if (onOpenPairing) {
        onOpenPairing(mode)
        return
      }
      if (onUnpair) {
        onUnpair()
        return
      }
      handleUpdatePc({ connected: true })
      showToast(`Paired with ${state.pc.name}`)
    },
    [onOpenPairing, onUnpair, handleUpdatePc, showToast, state.pc.name]
  )

  const handleUpdatePermission = useCallback((key, nextState) => {
    setOnboardingState((prev) => {
      const next = {
        ...prev,
        permissions: (prev.permissions || []).map((p) =>
          p.key === key ? { ...p, state: nextState } : p
        ),
      }
      saveOnboardingState(next)
      return next
    })
  }, [])

  const selectedLibraryItem =
    overlay?.type === 'item'
      ? state.libraryItems.find((it) => it.id === overlay.itemId) || state.libraryItems[0]
      : null

  const isLandscapeOverlay =
    overlay?.type === 'pc-screen' || overlay?.type === 'gamepad'

  const phase4Perms = {
    camera: permStateFor('camera') === 'allowed' ? 'granted' : permStateFor('camera'),
    microphone: permStateFor('microphone') === 'allowed' ? 'granted' : permStateFor('microphone'),
  }

  const pcDeckKey = state.pc.id || state.pc.name || 'default'
  const currentDeckGroups = getDeckForPc(phase4.deckByPc, pcDeckKey)
  const bankingPausedNow = Boolean(phase3.bankingPause || phase4.banking?.enabled)

  const handleToggleAppWindow = (winId) => {
    const target = phase4.appWindows.find((w) => w.id === winId)
    if (!target) return
    if (!target.open) {
      const openCount = phase4.appWindows.filter((w) => w.open).length
      if (openCount >= PHASE4_MAX_APP_WINDOWS) {
        showToast(`Window limit reached (${PHASE4_MAX_APP_WINDOWS} open apps max)`)
        return
      }
    }
    const pendingLabel = target.open ? 'Closing' : 'Opening'
    commitPhase4((prev) => ({
      ...prev,
      appWindows: prev.appWindows.map((w) =>
        w.id === winId ? { ...w, pending: pendingLabel } : w
      ),
    }))
    setTimeout(() => {
      commitPhase4((prev) => ({
        ...prev,
        appWindows: prev.appWindows.map((w) =>
          w.id === winId ? { ...w, open: !target.open, pending: null } : w
        ),
      }))
      showToast(`${target.name} ${target.open ? 'closed' : 'opened'} on ${state.pc.name}`)
    }, 220)
  }

  const handleDeckTileCommand = (tile) => {
    if (tile.confirm) {
      const actionMap = {
        'sys.sleep': 'sleep',
        'sys.restart': 'restart',
        'sys.shutdown': 'shutdown',
      }
      pushOverlay({ type: 'confirm', action: actionMap[tile.cmd] || 'sleep' })
      return
    }
    const outcome = resolveCommandOutcome({
      pcConnected: state.pc.connected,
      cmd: tile.cmd,
      bankingActive: bankingPausedNow,
    })
    if (outcome.status === 'failed') {
      showToast(`${state.pc.name} offline — command unavailable`)
      return
    }
    if (outcome.status === 'paused') {
      showToast(outcome.reason)
      return
    }
    if (tile.cmd === 'nav.camera') {
      handleOpenPhase3('camera')
      return
    }
    if (tile.cmd === 'nav.present') {
      handleOpenPhase3('present')
      return
    }
    if (tile.cmd === 'nav.desk') {
      handleOpenPhase3('desk')
      return
    }
    if (tile.cmd === 'nav.apps') {
      handleOpenPhase3('apps')
      return
    }
    if (tile.cmd === 'media.playPause') {
      const next = !phase4.metrics.pcPlaying
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, pcPlaying: next },
      }))
      handleUpdatePc({ media: { ...state.pc.media, playing: next } })
      showToast(next ? `Playing on ${state.pc.name}` : `Paused on ${state.pc.name}`)
      return
    }
    if (tile.cmd === 'media.mute') {
      const next = !phase4.metrics.pcMuted
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, pcMuted: next },
      }))
      showToast(next ? `${state.pc.name} muted` : `${state.pc.name} unmuted`)
      return
    }
    if (tile.cmd === 'media.mic') {
      const next = !phase4.metrics.pcMicMuted
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, pcMicMuted: next },
      }))
      showToast(next ? 'PC microphone muted' : 'PC microphone active')
      return
    }
    if (tile.cmd === 'media.volUp' || tile.cmd === 'media.volDown') {
      const delta = tile.cmd === 'media.volUp' ? 10 : -10
      const nextVol = Math.max(0, Math.min(100, phase4.metrics.volume + delta))
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, volume: nextVol },
      }))
      handleUpdatePc({ volume: nextVol })
      showToast(`Volume ${nextVol}%`)
      return
    }
    if (tile.cmd === 'capture.record') {
      const nextRec = !phase4.mirror.recording
      commitPhase4((prev) => ({
        ...prev,
        mirror: { ...prev.mirror, recording: nextRec, recordingSec: 0 },
      }))
      showToast(nextRec ? `Recording ${state.pc.name} screen` : 'Screen recording stopped')
      return
    }
    if (tile.cmd === 'capture.screenshot') {
      commitPhase4((prev) => ({
        ...prev,
        mirror: { ...prev.mirror, lastScreenshotAt: Date.now() },
      }))
      showToast(`Screenshot saved on ${state.pc.name}`)
      return
    }
    if (tile.cmd === 'capture.clip') {
      handleOpenPhase3('clipboard')
      return
    }
    if (tile.cmd === 'sys.night') {
      const next = !phase4.metrics.nightMode
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, nightMode: next },
      }))
      showToast(next ? 'Night light enabled' : 'Night light disabled')
      return
    }
    if (tile.cmd === 'sys.wake') {
      commitPhase4((prev) => ({
        ...prev,
        session: { ...prev.session, state: 'waking' },
      }))
      showToast(`Sent Wake-on-LAN to ${state.pc.name}`)
      setTimeout(() => {
        handleUpdatePc({ connected: true })
        commitPhase4((prev) => ({
          ...prev,
          session: { ...prev.session, state: 'live' },
        }))
      }, 450)
      return
    }
    if (tile.cmd === 'stream.live') {
      const next = !phase4.metrics.streaming
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, streaming: next },
      }))
      showToast(next ? 'Stream is live' : 'Stream stopped')
      return
    }
    if (tile.cmd === 'stream.scene') {
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, streamScene: tile.scene || 'Camera' },
      }))
      showToast(`Switched scene to ${tile.scene}`)
      return
    }
    if (tile.cmd === 'app.focus') {
      showToast(`Focused ${tile.label} on ${state.pc.name}`)
      return
    }
    showToast(`${tile.label} sent to ${state.pc.name}`)
  }

  const tabSlideVariants = useMemo(() => getTabSlideVariants(reducedMotion), [reducedMotion])
  const pushPageVariants = useMemo(() => getPushPageVariants(reducedMotion), [reducedMotion])

  const tasksStatusText = permsSummary.todoConnected
    ? phase5.tasksPrefs?.tokenExpired
      ? 'Reconnect needed'
      : 'Microsoft To Do'
    : 'Not connected'

  const effectiveState = useMemo(
    () => (noPcPreview ? { ...state, pc: { ...state.pc, connected: false } } : state),
    [noPcPreview, state]
  )

  return (
    <MotionConfig reducedMotion={motionConfigMode}>
      <div
        className={`m2-shell${tab === 'ask' && !overlay ? ' m2-shell--ask' : ''}${
          isLandscapeOverlay ? ' m2-shell--landscape' : ''
        }`}
        ref={shellRef}
      >
        <AnimatePresence mode="wait" custom={tabDir} initial={false}>
          <motion.div
            key={tab}
            custom={tabDir}
            variants={tabSlideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', willChange: 'transform, opacity' }}
          >
            {tab === 'home' && (
              <HomeTab
                state={effectiveState}
                permsSummary={permsSummary}
                transferQueue={transferQueue}
                timelineCount={phase3.timeline.length}
                onUpdatePc={handleUpdatePc}
                onToggleGroup={handleToggleGroup}
                onRequestConfirm={(action) => {
                  setToast(null)
                  pushOverlay({ type: 'confirm', action })
                }}
                onNavigateTab={switchTab}
                onOpenLibraryItem={(itemId) => setOverlay({ type: 'item', itemId })}
                onOpenNewCollection={() => setOverlay({ type: 'new-collection' })}
                onOpenAddTask={() => setOverlay({ type: 'add-task' })}
                onOpenPairing={handleOpenPairing}
                onOpenPermissions={() => setOverlay({ type: 'permissions' })}
                onOpenPhase3={handleOpenPhase3}
                onSendClipboardToPc={() => {
                  const nextClips = appendClip(phase3.clips, {
                    id: `clip-${Date.now()}`,
                    type: 'text',
                    preview: `Synced snippet to ${state.pc.name}`,
                    fullValue: `Synced snippet to ${state.pc.name}`,
                    sourceDevice: 'phone',
                    direction: 'phone-to-pc',
                    timeLabel: 'Text, from phone, now',
                    pinned: false,
                    sensitive: false,
                    createdAt: Date.now(),
                  })
                  commitPhase3((prev) => ({ ...prev, clips: nextClips }))
                  persistEncryptedClips(nextClips)
                  pushTimeline({
                    type: 'clipboard',
                    icon: 'clip',
                    title: 'Sent clipboard',
                    detail: `Sent to ${state.pc.name}`,
                  })
                  showToast(`Clipboard sent to ${state.pc.name}`)
                }}
                onToast={showToast}
              />
            )}

            {tab === 'library' && (
              <LibraryTab
                state={state}
                networkOnline={networkOnline}
                defaultView={phase5.libraryPrefs?.defaultView || 'list'}
                onOpenSearch={() => setOverlay({ type: 'search' })}
                onOpenItem={(itemId) => setOverlay({ type: 'item', itemId })}
                onOpenNewCollection={() => setOverlay({ type: 'new-collection' })}
                onOpenLibrarySettings={() => pushOverlay({ type: 'settings-library' })}
                onChangeDefaultView={(v) =>
                  commitPhase5((prev) => ({
                    ...prev,
                    libraryPrefs: { ...prev.libraryPrefs, defaultView: v },
                  }))
                }
                onToast={showToast}
              />
            )}

            {tab === 'ask' && (
              <AskTab
                state={state}
                onSelectModel={(modelId) => commitState((prev) => ({ ...prev, selectedModelId: modelId }))}
                onUpsertChat={handleUpsertChat}
                onDeleteChat={handleDeleteChat}
                onOpenLibraryItem={(itemId) => setOverlay({ type: 'item', itemId })}
                onNavigateTab={switchTab}
                onOpenGeminiSetup={() => setOverlay({ type: 'gemini' })}
                onOpenAccountSettings={() => pushOverlay({ type: 'settings-account' })}
                onToast={showToast}
              />
            )}

            {tab === 'tasks' && (
              <TasksTab
                state={state}
                onToggleTask={handleToggleTask}
                onOpenAddTask={() => setOverlay({ type: 'add-task' })}
              />
            )}
          </motion.div>
        </AnimatePresence>

        {/* Bottom 4-tab floating pill + Quick-Add FAB */}
        {!overlay && (
          <div className="m2-nav-dock">
            <nav className="m2-nav-pill" aria-label="Primary navigation">
              {TABS.map(({ id, label, Icon }) => {
                const active = tab === id
                return (
                  <AppButton
                    key={id}
                    variant="plain"
                    aria-label={label}
                    aria-current={active ? 'page' : undefined}
                    className={`m2-tab-btn${active ? ' is-active' : ''}`}
                    style={{ position: 'relative' }}
                    onClick={() => switchTab(id)}
                  >
                    {active ? (
                      <motion.span
                        layoutId="m2-nav-active-pill"
                        className="m2-tab-pill-bg"
                        transition={reducedMotion ? { duration: 0.01 } : M_SPRING_PILL}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="m2-tab-btn-inner">
                      <Icon size={20} strokeWidth={2.1} aria-hidden="true" />
                      {active && <span>{label}</span>}
                    </span>
                  </AppButton>
                )
              })}
            </nav>

            <AppButton
              variant="plain"
              className="m2-fab"
              aria-label="Quick add"
              onClick={() => {
                triggerHaptic('light')
                setOverlay({ type: 'search' })
              }}
            >
              <Plus size={24} strokeWidth={2.2} aria-hidden="true" />
            </AppButton>
          </div>
        )}

        {/* Instant un-animated Search per Phase 02 contract */}
        {overlay?.type === 'search' && (
          <SearchScreen
            state={state}
            permsSummary={permsSummary}
            onClose={() => setOverlay(null)}
            onAddRecent={(term) =>
              commitState((prev) => ({
                ...prev,
                recentSearches: [term, ...prev.recentSearches.filter((t) => t !== term)].slice(0, 5),
              }))
            }
            onOpenLibraryItem={(itemId) => setOverlay({ type: 'item', itemId })}
            onNavigateTab={switchTab}
            onRunCommand={(cmd) => {
              if (cmd.action === 'add_task') setOverlay({ type: 'add-task' })
              else if (cmd.action === 'new_collection') setOverlay({ type: 'new-collection' })
              else if (cmd.route) handleOpenPhase3(cmd.route)
              else switchTab(cmd.tab || 'home')
            }}
          />
        )}

        {/* Animated right-push detail & form sheets */}
        <AnimatePresence>
          {overlay && overlay.type !== 'search' && (
            <motion.div
              key={`${overlay.type}:${overlay.conversationId || overlay.action || ''}`}
              variants={pushPageVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              style={{ position: 'absolute', inset: 0, zIndex: 80, pointerEvents: 'auto', willChange: 'transform, opacity' }}
            >
              {overlay.type === 'confirm' && (
                <ConfirmScreen
                  action={overlay.action}
                  actionMeta={overlay.meta}
                  pcName={state.pc.name}
                  onConfirm={handleConfirmAction}
                  onCancel={popOverlay}
                />
              )}

              {overlay.type === 'item' && (
                <ItemDetailScreen
                  item={selectedLibraryItem}
                  collections={state.collections}
                  onClose={popOverlay}
                  onToggleSaved={handleToggleSaved}
                  onToggleItemCollection={handleToggleItemCollection}
                  onAskAboutItem={(it) => {
                    const askChat = {
                      id: `chat-item-${it.id}`,
                      title: it.title.slice(0, 32),
                      meta: 'Just now',
                      model: 'Gemini 2.5 Flash',
                      messages: [
                        { id: `m-u-${Date.now()}`, role: 'user', text: `Tell me more about ${it.title}.` },
                        {
                          id: `m-a-${Date.now() + 1}`,
                          role: 'assistant',
                          text: `${it.title}: ${it.snippet}`,
                          citations: [{ type: 'library', id: it.id, label: it.title }],
                        },
                      ],
                    }
                    handleUpsertChat(askChat)
                    setOverlay(null)
                    switchTab('ask')
                  }}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'new-collection' && (
                <NewCollectionSheet
                  existingCollections={state.collections}
                  onCreate={handleCreateCollection}
                  onCancel={popOverlay}
                />
              )}

              {overlay.type === 'add-task' && (
                <AddTaskSheet
                  todoConnected={permsSummary.todoConnected}
                  onSave={handleSaveTask}
                  onCancel={popOverlay}
                />
              )}

              {overlay.type === 'permissions' && (
                <OnbPermissions
                  permissions={onboardingState.permissions}
                  onUpdatePermission={handleUpdatePermission}
                  onBack={popOverlay}
                  onDone={popOverlay}
                />
              )}

              {overlay.type === 'gemini' && (
                <OnbGemini
                  onBack={popOverlay}
                  onSaveKey={() => {
                    setOnboardingState((prev) => {
                      const next = { ...prev, geminiConfigured: true }
                      saveOnboardingState(next)
                      return next
                    })
                    popOverlay()
                    showToast('Gemini API key saved on this phone')
                  }}
                  onSkip={popOverlay}
                />
              )}

              {overlay.type === 'disconnected' && (
                <DisconnectedScreen
                  pcName={state.pc.name}
                  connection={phase3.connection}
                  pcConnected={state.pc.connected}
                  offlineQueueCount={getTransferSummary(transferQueue).offlineCount}
                  onBack={popOverlay}
                  onUpdateConnection={(patch) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      connection: { ...prev.connection, ...patch },
                    }))
                  }
                  onReconnectSuccess={() => {
                    handleUpdatePc({ connected: true })
                    commitTransfers((prev) => drainOfflineQueue(prev, { pcConnected: true }))
                    commitPhase3((prev) => ({
                      ...prev,
                      connection: { ...prev.connection, status: 'connected', attempt: 0, lastError: '' },
                      conversations: prev.conversations.map((c) => ({
                        ...c,
                        messages: (c.messages || []).map((m) =>
                          m.state === 'queued' ? { ...m, state: 'sent' } : m
                        ),
                      })),
                    }))
                    showToast(`Reconnected to ${state.pc.name}`)
                    popOverlay()
                  }}
                  onOpenClipboard={() => pushOverlay({ type: 'clipboard' })}
                  onOpenFiles={() => pushOverlay({ type: 'files' })}
                  onOpenDoctor={() => pushOverlay({ type: 'doctor' })}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'clipboard' && (
                <ClipboardScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  clips={phase3.clips}
                  clipsLocked={phase3.clipsLocked}
                  bankingPause={phase3.bankingPause}
                  onBack={popOverlay}
                  onDone={() => setOverlay(null)}
                  onTogglePin={(clipId) => {
                    const nextClips = phase3.clips.map((c) =>
                      c.id === clipId ? { ...c, pinned: !c.pinned } : c
                    )
                    commitPhase3((prev) => ({ ...prev, clips: nextClips }))
                    persistEncryptedClips(nextClips)
                  }}
                  onDeleteClip={(clipId) => {
                    const removed = phase3.clips.find((c) => c.id === clipId)
                    if (!removed) return
                    const nextClips = phase3.clips.filter((c) => c.id !== clipId)
                    commitPhase3((prev) => ({ ...prev, clips: nextClips }))
                    persistEncryptedClips(nextClips)
                    showToast('Clip deleted', 'Undo', () => {
                      commitPhase3((prev) => {
                        const restored = appendClip(prev.clips, removed)
                        persistEncryptedClips(restored)
                        return { ...prev, clips: restored }
                      })
                    })
                  }}
                  onRequestClearAll={(count) =>
                    pushOverlay({ type: 'confirm', action: 'clear-clipboard', meta: { count } })
                  }
                  onUnlockClips={() => commitPhase3((prev) => ({ ...prev, clipsLocked: false }))}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'files' && (
                <FilesScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  queue={transferQueue}
                  sharedFolders={phase3.sharedFolders}
                  onBack={popOverlay}
                  onOpenTab={(nextType) => pushOverlay({ type: nextType })}
                  onPause={(id) => commitTransfers((prev) => pauseTransfer(prev, id))}
                  onResume={(id) =>
                    commitTransfers((prev) => resumeTransfer(prev, id, { pcConnected: state.pc.connected }))
                  }
                  onRetry={(id) =>
                    commitTransfers((prev) => retryTransfer(prev, id, { pcConnected: state.pc.connected }))
                  }
                  onCancel={(id) => commitTransfers((prev) => cancelTransfer(prev, id))}
                  onEnqueue={(items, opts) => {
                    commitTransfers((prev) => {
                      const { queue: next } = enqueueTransfer(prev, items, {
                        pcConnected: state.pc.connected,
                        ...opts,
                      })
                      return next
                    })
                    showToast(
                      state.pc.connected
                        ? `Queued ${items[0]?.fileName || 'file'}`
                        : 'Saved to queue — Send when reconnected'
                    )
                  }}
                  onUpdateSharedFolders={(folders) =>
                    commitPhase3((prev) => ({ ...prev, sharedFolders: folders }))
                  }
                  onOpenDisconnected={() => pushOverlay({ type: 'disconnected' })}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'files-pc' && (
                <FilesPCScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  filesPermission={permStateFor('files')}
                  sortBy={phase3.pcBrowserSort}
                  onChangeSort={(sort) => commitPhase3((prev) => ({ ...prev, pcBrowserSort: sort }))}
                  onBack={popOverlay}
                  onOpenTab={(nextType) => {
                    if (nextType === 'files') popOverlay()
                    else replaceOverlay({ type: nextType })
                  }}
                  onDownloadEntries={(entries) => {
                    const jobs = entries.map((e) => ({
                      fileName: e.name,
                      size: e.bytes || 1200 * 1024,
                      kind: e.kind === 'image' ? 'image' : 'file',
                      direction: 'pc-to-phone',
                      source: state.pc.name,
                      target: 'This phone',
                    }))
                    commitTransfers((prev) =>
                      enqueueTransfer(prev, jobs, { pcConnected: state.pc.connected }).queue
                    )
                    showToast(`Queued ${entries.length} download${entries.length === 1 ? '' : 's'}`)
                    popOverlay()
                  }}
                  onRequestPermission={() => {
                    handleUpdatePermission('files', 'allowed')
                    showToast('Files access allowed')
                  }}
                  onOpenDisconnected={() => pushOverlay({ type: 'disconnected' })}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'nearby' && (
                <NearbyScreen
                  nearby={{
                    ...phase3.nearby,
                    permissionState: permStateFor('nearby_devices'),
                  }}
                  onBack={popOverlay}
                  onOpenTab={(nextType) => {
                    if (nextType === 'files') popOverlay()
                    else replaceOverlay({ type: nextType })
                  }}
                  onUpdateNearby={(patch) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      nearby: { ...prev.nearby, ...patch },
                    }))
                  }
                  onSendToDevice={(file, device) => {
                    commitTransfers((prev) =>
                      enqueueTransfer(
                        prev,
                        [
                          {
                            ...file,
                            direction: 'nearby',
                            source: 'This phone',
                            target: device.name,
                          },
                        ],
                        { pcConnected: true, nearbyOnline: true }
                      ).queue
                    )
                    pushTimeline({
                      type: 'files',
                      icon: 'file',
                      title: file.fileName,
                      detail: `Sent to ${device.name}`,
                    })
                    showToast(`Sending ${file.fileName} to ${device.name}`)
                    popOverlay()
                  }}
                  onRequestNearbyPermission={() => {
                    handleUpdatePermission('nearby_devices', 'allowed')
                    showToast('Nearby devices allowed')
                  }}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'photos' && (
                <PhotosScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  photos={phase3.photos}
                  photosAccess={
                    permStateFor('photos_videos') === 'allowed' ? phase3.photosAccess : permStateFor('photos_videos')
                  }
                  stripPhotoLocation={phase3.stripPhotoLocation}
                  onBack={popOverlay}
                  onChangeStripLocation={(val) =>
                    commitPhase3((prev) => ({ ...prev, stripPhotoLocation: val }))
                  }
                  onRequestPhotoPermission={() => {
                    handleUpdatePermission('photos_videos', 'allowed')
                    commitPhase3((prev) => ({ ...prev, photosAccess: 'allowed' }))
                    showToast('Photos and videos allowed')
                  }}
                  onSendSelectedPhotos={(items, { stripLocation }) => {
                    const jobs = items.map((p) => ({
                      fileName: p.fileName,
                      mime: p.mime,
                      kind: 'image',
                      size: p.bytes,
                      direction: 'phone-to-pc',
                      source: 'Photos',
                      target: state.pc.name,
                      stripLocation,
                    }))
                    commitTransfers((prev) =>
                      enqueueTransfer(prev, jobs, { pcConnected: state.pc.connected }).queue
                    )
                    pushTimeline({
                      type: 'files',
                      icon: 'img',
                      title: items.length === 1 ? items[0].fileName : `${items.length} photos`,
                      detail: state.pc.connected ? `Sent to ${state.pc.name}` : 'Queued until reconnected',
                    })
                    showToast(
                      state.pc.connected
                        ? `Sending ${items.length} to ${state.pc.name}`
                        : `${items.length} queued — Send when reconnected`
                    )
                  }}
                  onOpenDisconnected={() => pushOverlay({ type: 'disconnected' })}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'alerts' && (
                <AlertsScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  notifications={phase3.notifications}
                  notificationAccess={permStateFor('notifications')}
                  mirroringPaused={phase3.mirroringPaused}
                  bankingPause={phase3.bankingPause}
                  lockScreenUnlocked={phase3.lockScreenUnlocked}
                  optedInApps={phase3.optedInNotificationApps}
                  onBack={popOverlay}
                  onToggleMirroringPaused={(val) =>
                    commitPhase3((prev) => ({ ...prev, mirroringPaused: val }))
                  }
                  onToggleOptInApp={(appName) =>
                    commitPhase3((prev) => {
                      const has = prev.optedInNotificationApps.includes(appName)
                      return {
                        ...prev,
                        optedInNotificationApps: has
                          ? prev.optedInNotificationApps.filter((a) => a !== appName)
                          : [...prev.optedInNotificationApps, appName],
                      }
                    })
                  }
                  onRequestNotificationAccess={() => {
                    handleUpdatePermission('notifications', 'allowed')
                    showToast('Notification access allowed')
                  }}
                  onClearNotification={(id) => {
                    const removed = phase3.notifications.find((n) => n.id === id)
                    if (!removed) return
                    commitPhase3((prev) => ({
                      ...prev,
                      notifications: prev.notifications.filter((n) => n.id !== id),
                    }))
                    showToast('Notification cleared', 'Undo', () => {
                      commitPhase3((prev) => ({
                        ...prev,
                        notifications: [removed, ...prev.notifications],
                      }))
                    })
                  }}
                  onMarkRead={(id) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      notifications: prev.notifications.map((n) =>
                        n.id === id ? { ...n, read: true } : n
                      ),
                    }))
                  }
                  onOpenChat={(conversationId) => pushOverlay({ type: 'chat', conversationId })}
                  onOpenPhotos={() => pushOverlay({ type: 'photos' })}
                  onOpenCalls={() => pushOverlay({ type: 'calls' })}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'messages' && (
                <MessagesScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  smsPermission={permStateFor('sms_contacts')}
                  conversations={phase3.conversations}
                  onBack={popOverlay}
                  onOpenChat={(conversationId) => {
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === conversationId ? { ...c, unreadCount: 0 } : c
                      ),
                    }))
                    pushOverlay({ type: 'chat', conversationId })
                  }}
                  onOpenContacts={() => pushOverlay({ type: 'contacts' })}
                  onToggleThreadRead={(id) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === id ? { ...c, unreadCount: c.unreadCount > 0 ? 0 : 1 } : c
                      ),
                    }))
                  }
                  onToggleThreadPin={(id) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === id ? { ...c, pinned: !c.pinned } : c
                      ),
                    }))
                  }
                  onToggleThreadMute={(id) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === id ? { ...c, muted: !c.muted } : c
                      ),
                    }))
                  }
                  onDeleteThread={(id) => {
                    const removed = phase3.conversations.find((c) => c.id === id)
                    if (!removed) return
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.filter((c) => c.id !== id),
                    }))
                    showToast(`Deleted conversation with ${removed.contact}`, 'Undo', () => {
                      commitPhase3((prev) => ({
                        ...prev,
                        conversations: [removed, ...prev.conversations],
                      }))
                    })
                  }}
                  onRequestSmsPermission={() => {
                    handleUpdatePermission('sms_contacts', 'allowed')
                    showToast('SMS and contacts allowed')
                  }}
                />
              )}

              {overlay.type === 'chat' && (
                <ChatScreen
                  conversation={
                    phase3.conversations.find((c) => c.id === overlay.conversationId) ||
                    phase3.conversations[0]
                  }
                  pcConnected={state.pc.connected}
                  onBack={popOverlay}
                  onDraftChange={(convId, draftText) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === convId ? { ...c, draft: draftText } : c
                      ),
                    }))
                  }
                  onUpdateQueuedAttachments={(convId, count) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === convId ? { ...c, queuedAttachmentsCount: count } : c
                      ),
                    }))
                  }
                  onSendMessage={(convId, text, attachments) => {
                    const msgId = `cm-${Date.now()}`
                    const online = state.pc.connected
                    const newMsg = {
                      id: msgId,
                      direction: 'out',
                      body: text,
                      attachments: attachments || [],
                      state: online ? 'sending' : 'queued',
                      timeLabel: 'Now',
                      dateGroup: 'Today',
                    }
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === convId
                          ? {
                              ...c,
                              lastMessage: text || attachments?.[0]?.name || c.lastMessage,
                              timeLabel: 'Now',
                              messages: [...(c.messages || []), newMsg],
                            }
                          : c
                      ),
                    }))
                    if (online) {
                      setTimeout(() => {
                        commitPhase3((prev) => ({
                          ...prev,
                          conversations: prev.conversations.map((c) =>
                            c.id === convId
                              ? {
                                  ...c,
                                  messages: c.messages.map((m) =>
                                    m.id === msgId ? { ...m, state: 'delivered' } : m
                                  ),
                                }
                              : c
                          ),
                        }))
                      }, 160)
                      setTimeout(() => {
                        commitPhase3((prev) => ({
                          ...prev,
                          conversations: prev.conversations.map((c) =>
                            c.id === convId
                              ? {
                                  ...c,
                                  lastMessage: 'Got it, thanks',
                                  messages: [
                                    ...c.messages,
                                    {
                                      id: `cm-reply-${Date.now()}`,
                                      direction: 'in',
                                      body: 'Got it, thanks',
                                      attachments: [],
                                      state: 'read',
                                      timeLabel: 'Now',
                                      dateGroup: 'Today',
                                    },
                                  ],
                                }
                              : c
                          ),
                        }))
                      }, 420)
                    } else {
                      showToast('Message queued until online')
                    }
                  }}
                  onRetryMessage={(convId, msgId) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === convId
                          ? {
                              ...c,
                              messages: c.messages.map((m) =>
                                m.id === msgId
                                  ? { ...m, state: state.pc.connected ? 'delivered' : 'queued' }
                                  : m
                              ),
                            }
                          : c
                      ),
                    }))
                  }
                  onDeleteMessage={(convId, msgId) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === convId
                          ? { ...c, messages: c.messages.filter((m) => m.id !== msgId) }
                          : c
                      ),
                    }))
                  }
                  onStartCall={(contactName, number) => {
                    commitPhase3((prev) => ({
                      ...prev,
                      activeCall: {
                        id: `call-${Date.now()}`,
                        contact: contactName,
                        number,
                        direction: 'outgoing',
                        state: 'ongoing',
                        route: state.pc.connected ? 'pc' : 'phone',
                        elapsedSec: 0,
                        muted: false,
                        held: false,
                      },
                    }))
                    pushOverlay({ type: 'calls' })
                  }}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'calls' && (
                <CallsScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  phonePermission={permStateFor('phone_calls')}
                  simAvailable={phase3.simAvailable}
                  whatsappInstalled={phase3.whatsappInstalled}
                  activeCall={phase3.activeCall}
                  callRecents={phase3.callRecents}
                  onBack={popOverlay}
                  onToggleMute={() =>
                    commitPhase3((prev) =>
                      prev.activeCall
                        ? { ...prev, activeCall: { ...prev.activeCall, muted: !prev.activeCall.muted } }
                        : prev
                    )
                  }
                  onToggleRoute={() =>
                    commitPhase3((prev) =>
                      prev.activeCall
                        ? {
                            ...prev,
                            activeCall: {
                              ...prev.activeCall,
                              route: prev.activeCall.route === 'pc' ? 'phone' : 'pc',
                            },
                          }
                        : prev
                    )
                  }
                  onToggleHold={() =>
                    commitPhase3((prev) =>
                      prev.activeCall
                        ? {
                            ...prev,
                            activeCall: {
                              ...prev.activeCall,
                              held: !prev.activeCall.held,
                              state: !prev.activeCall.held ? 'held' : 'ongoing',
                            },
                          }
                        : prev
                    )
                  }
                  onEndCall={() => {
                    const current = phase3.activeCall
                    if (!current) return
                    commitPhase3((prev) => ({
                      ...prev,
                      activeCall: { ...prev.activeCall, state: 'ended', held: false },
                      callRecents: [
                        {
                          id: `call-${Date.now()}`,
                          contact: current.contact,
                          number: current.number,
                          meta: `Outgoing, ${formatTimer(current.elapsedSec)}`,
                          direction: 'outgoing',
                          app: 'phone',
                          missed: false,
                        },
                        ...prev.callRecents,
                      ],
                    }))
                    pushTimeline({
                      type: 'calls',
                      icon: 'call',
                      title: `Call with ${current.contact}`,
                      detail: current.route === 'pc' && state.pc.connected ? 'Audio routed to PC' : 'Audio on phone',
                    })
                    showToast('Call ended')
                  }}
                  onCallRecent={(item) => {
                    commitPhase3((prev) => ({
                      ...prev,
                      activeCall: {
                        id: `call-${Date.now()}`,
                        contact: item.contact,
                        number: item.number,
                        direction: 'outgoing',
                        state: 'ongoing',
                        route: state.pc.connected ? 'pc' : 'phone',
                        elapsedSec: 0,
                        muted: false,
                        held: false,
                      },
                    }))
                    showToast(`Calling ${item.contact}`)
                  }}
                  onOpenContacts={() => pushOverlay({ type: 'contacts' })}
                  onOpenDial={() => pushOverlay({ type: 'dial' })}
                  onRequestPhonePermission={() => {
                    handleUpdatePermission('phone_calls', 'allowed')
                    showToast('Phone and call log allowed')
                  }}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'contacts' && (
                <ContactsScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  contacts={phase3.contacts}
                  contactsPermission={permStateFor('sms_contacts')}
                  onBack={popOverlay}
                  onOpenChatForContact={(contact) => {
                    let convId = contact.conversationId
                    if (!convId || !phase3.conversations.some((c) => c.id === convId)) {
                      convId = `conv-${contact.id}`
                      commitPhase3((prev) => ({
                        ...prev,
                        conversations: [
                          {
                            id: convId,
                            contactId: contact.id,
                            contact: contact.name,
                            number: contact.number,
                            channel: 'SMS',
                            unreadCount: 0,
                            lastMessage: 'New conversation',
                            timeLabel: 'Now',
                            icon: 'msg',
                            messages: [],
                            draft: '',
                          },
                          ...prev.conversations,
                        ],
                      }))
                    }
                    replaceOverlay({ type: 'chat', conversationId: convId })
                  }}
                  onCallContact={(contact) => {
                    commitPhase3((prev) => ({
                      ...prev,
                      activeCall: {
                        id: `call-${Date.now()}`,
                        contact: contact.name,
                        number: contact.number,
                        direction: 'outgoing',
                        state: 'ongoing',
                        route: state.pc.connected ? 'pc' : 'phone',
                        elapsedSec: 0,
                        muted: false,
                        held: false,
                      },
                    }))
                    replaceOverlay({ type: 'calls' })
                  }}
                  onOpenDial={() => replaceOverlay({ type: 'dial' })}
                  onRequestContactsPermission={() => {
                    handleUpdatePermission('sms_contacts', 'allowed')
                    showToast('Contacts access allowed')
                  }}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'dial' && (
                <DialScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  phonePermission={permStateFor('phone_calls')}
                  simAvailable={phase3.simAvailable}
                  onBack={popOverlay}
                  onPlaceCall={(formattedNumber, route) => {
                    commitPhase3((prev) => ({
                      ...prev,
                      activeCall: {
                        id: `call-${Date.now()}`,
                        contact: formattedNumber,
                        number: formattedNumber,
                        direction: 'outgoing',
                        state: 'ongoing',
                        route,
                        elapsedSec: 0,
                        muted: false,
                        held: false,
                      },
                      callRecents: [
                        {
                          id: `call-${Date.now()}`,
                          contact: formattedNumber,
                          number: formattedNumber,
                          meta: 'Outgoing, just now',
                          direction: 'outgoing',
                          app: 'phone',
                          missed: false,
                        },
                        ...prev.callRecents,
                      ],
                    }))
                    showToast(
                      route === 'pc'
                        ? `Calling ${formattedNumber} (audio on ${state.pc.name})`
                        : `Calling ${formattedNumber} on phone`
                    )
                    popOverlay()
                  }}
                  onRequestPhonePermission={() => {
                    handleUpdatePermission('phone_calls', 'allowed')
                    showToast('Phone permission allowed')
                  }}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'recorder' && (
                <RecorderScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  micPermission={permStateFor('microphone')}
                  recorder={phase3.recorder}
                  onBack={popOverlay}
                  onStartRecording={() =>
                    commitPhase3((prev) => ({
                      ...prev,
                      recorder: { ...prev.recorder, status: 'recording', elapsedSec: 0, markers: [] },
                    }))
                  }
                  onPauseResume={() =>
                    commitPhase3((prev) => ({
                      ...prev,
                      recorder: {
                        ...prev.recorder,
                        status: prev.recorder.status === 'recording' ? 'paused' : 'recording',
                      },
                    }))
                  }
                  onAddMarker={() =>
                    commitPhase3((prev) => {
                      const nextIdx = prev.recorder.markers.length + 1
                      const timeLabel = formatTimer(prev.recorder.elapsedSec)
                      return {
                        ...prev,
                        recorder: {
                          ...prev.recorder,
                          markers: [
                            ...prev.recorder.markers,
                            {
                              id: `mk-${Date.now()}`,
                              label: `Marker ${nextIdx}`,
                              timeSec: prev.recorder.elapsedSec,
                              timeLabel,
                            },
                          ],
                        },
                      }
                    })
                  }
                  onRenameMarker={(id, label) =>
                    commitPhase3((prev) => ({
                      ...prev,
                      recorder: {
                        ...prev.recorder,
                        markers: prev.recorder.markers.map((m) => (m.id === id ? { ...m, label } : m)),
                      },
                    }))
                  }
                  onDeleteMarker={(id) => {
                    const removed = phase3.recorder.markers.find((m) => m.id === id)
                    if (!removed) return
                    commitPhase3((prev) => ({
                      ...prev,
                      recorder: {
                        ...prev.recorder,
                        markers: prev.recorder.markers.filter((m) => m.id !== id),
                      },
                    }))
                    showToast('Marker removed', 'Undo', () => {
                      commitPhase3((prev) => ({
                        ...prev,
                        recorder: {
                          ...prev.recorder,
                          markers: [...prev.recorder.markers, removed],
                        },
                      }))
                    })
                  }}
                  onStopAndSend={() => {
                    const sec = Math.max(1, phase3.recorder.elapsedSec)
                    const fileName = `Voice-note-${new Date().toISOString().slice(11, 16).replace(':', '')}.m4a`
                    const recEntry = {
                      id: `rec-${Date.now()}`,
                      title: `Voice note (${formatTimer(sec)})`,
                      durationSec: sec,
                      durationLabel: formatTimer(sec),
                      state: state.pc.connected ? 'on-pc' : 'queued',
                      createdAt: Date.now(),
                      markers: phase3.recorder.markers,
                    }
                    commitTransfers((prev) =>
                      enqueueTransfer(
                        prev,
                        [
                          {
                            fileName,
                            mime: 'audio/mp4',
                            kind: 'audio',
                            size: sec * 32000,
                            direction: 'phone-to-pc',
                            source: 'Voice recorder',
                            target: state.pc.name,
                          },
                        ],
                        { pcConnected: state.pc.connected }
                      ).queue
                    )
                    commitPhase3((prev) => ({
                      ...prev,
                      recorder: {
                        ...prev.recorder,
                        status: 'idle',
                        elapsedSec: 0,
                        markers: [],
                        earlier: [recEntry, ...prev.recorder.earlier],
                      },
                    }))
                    pushTimeline({
                      type: 'files',
                      icon: 'file',
                      title: fileName,
                      detail: state.pc.connected ? `Sent to ${state.pc.name}` : 'Queued until reconnected',
                    })
                    showToast(
                      state.pc.connected
                        ? `Saved and sending to ${state.pc.name}`
                        : 'Saved locally — queued until online'
                    )
                  }}
                  onRequestDiscard={() => pushOverlay({ type: 'confirm', action: 'discard-recording' })}
                  onRequestMicPermission={() => {
                    handleUpdatePermission('microphone', 'allowed')
                    showToast('Microphone access allowed')
                  }}
                />
              )}

              {overlay.type === 'timeline' && (
                <TimelineScreen
                  events={phase3.timeline}
                  onBack={popOverlay}
                  onOpenEventTarget={(ev) => {
                    if (ev.type === 'clipboard' && phase3.clips.some((c) => c.id === ev.refId)) {
                      pushOverlay({ type: 'clipboard' })
                      return true
                    }
                    if (ev.type === 'calls') {
                      pushOverlay({ type: 'calls' })
                      return true
                    }
                    if (ev.type === 'files' && transferQueue.some((j) => j.id === ev.refId)) {
                      pushOverlay({ type: 'files' })
                      return true
                    }
                    return false
                  }}
                  onRequestClearTimeline={(count) =>
                    pushOverlay({ type: 'confirm', action: 'clear-timeline', meta: { count } })
                  }
                />
              )}

              {overlay.type === 'guide' && (
                <GuideScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  pc={state.pc}
                  permissions={onboardingState.permissions}
                  pcUnlockEnabled={phase3.pcUnlockEnabled}
                  onBack={popOverlay}
                  onGrantPermission={(key) => {
                    handleUpdatePermission(key, 'allowed')
                    showToast('Permission granted')
                  }}
                  onOpenPermissions={() => pushOverlay({ type: 'permissions' })}
                  onOpenClipboard={() => pushOverlay({ type: 'clipboard' })}
                  onOpenRoute={handleOpenPhase3}
                  onUpdatePc={handleUpdatePc}
                  onTogglePcUnlock={(val) => {
                    commitPhase3((prev) => ({ ...prev, pcUnlockEnabled: val }))
                    showToast(val ? 'Biometric PC unlock enabled' : 'Biometric PC unlock disabled')
                  }}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'camera' && (
                <CameraScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  camera={phase4.camera}
                  permissions={phase4Perms}
                  onGrantPermission={(k) => {
                    handleUpdatePermission(k, 'allowed')
                    showToast(`${k === 'camera' ? 'Camera' : 'Microphone'} access allowed`)
                  }}
                  onUpdateCamera={(patch) =>
                    commitPhase4((prev) => ({ ...prev, camera: { ...prev.camera, ...patch } }))
                  }
                  onOpenScanner={() => pushOverlay({ type: 'scanner' })}
                  onOpenPhotos={() => handleOpenPhase3('photos')}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'scanner' && (
                <ScannerScreen
                  pcName={state.pc.name}
                  scanner={phase4.scanner}
                  permissions={phase4Perms}
                  onGrantPermission={(k) => {
                    handleUpdatePermission(k, 'allowed')
                    showToast('Camera access allowed')
                  }}
                  onUpdateScanner={(patch) =>
                    commitPhase4((prev) => ({ ...prev, scanner: { ...prev.scanner, ...patch } }))
                  }
                  onSendScanToPc={(pages) => {
                    const totalBytes = pages.reduce((acc, p) => acc + (p.sizeBytes || 350000), 0)
                    const fileName = `Scan-${new Date().toISOString().slice(11, 16).replace(':', '')}.pdf`
                    const res = enqueueTransfer(
                      transferQueue,
                      [
                        {
                          fileName,
                          mime: 'application/pdf',
                          kind: 'doc',
                          size: totalBytes,
                          direction: 'phone-to-pc',
                          source: 'Scanner',
                          target: state.pc.name,
                        },
                      ],
                      { pcConnected: state.pc.connected }
                    )
                    commitTransfers(res.queue)
                    pushTimeline({
                      type: 'files',
                      icon: 'file',
                      title: fileName,
                      detail: state.pc.connected ? `Scanned to ${state.pc.name}` : 'Queued until online',
                    })
                    showToast(
                      state.pc.connected
                        ? `Sending ${fileName} to ${state.pc.name}`
                        : `Queued ${fileName} until online`
                    )
                    handleOpenPhase3('files')
                  }}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'mirror' && (
                <MirrorScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  session={phase4.session}
                  mirror={phase4.mirror}
                  openAppCount={phase4.appWindows.filter((w) => w.open).length}
                  onUpdateMirror={(patch) =>
                    commitPhase4((prev) => ({ ...prev, mirror: { ...prev.mirror, ...patch } }))
                  }
                  onUpdatePc={handleUpdatePc}
                  onTakeScreenshot={() => {
                    commitPhase4((prev) => ({
                      ...prev,
                      mirror: { ...prev.mirror, lastScreenshotAt: Date.now() },
                    }))
                    showToast(`Screenshot saved on ${state.pc.name}`)
                  }}
                  onToggleRecording={() => {
                    const nextRec = !phase4.mirror.recording
                    commitPhase4((prev) => ({
                      ...prev,
                      mirror: { ...prev.mirror, recording: nextRec, recordingSec: 0 },
                    }))
                    showToast(nextRec ? 'Recording phone screen to PC' : 'Recording saved')
                  }}
                  onStopMirror={() => {
                    if (phase4.mirror.recording) {
                      pushOverlay({ type: 'confirm', action: 'end-mirror-recording' })
                      return
                    }
                    commitPhase4((prev) => ({
                      ...prev,
                      mirror: { ...prev.mirror, live: false, darkenScreen: false },
                    }))
                    handleUpdatePc({ sharingScreen: false })
                    popOverlay()
                    showToast('Screen mirroring stopped')
                  }}
                  onOpenApps={() => pushOverlay({ type: 'apps' })}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'remote' && (
                <RemoteScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  session={phase4.session}
                  remote={phase4.remote}
                  permissions={phase4Perms}
                  onGrantPermission={(k) => handleUpdatePermission(k, 'allowed')}
                  onSelectMode={(mode) => {
                    if (mode === 'touchpad') return
                    pushOverlay({ type: mode })
                  }}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onSendCommand={(_cmd, label) => {
                    if (label && label !== 'Left click') showToast(`${label} sent to ${state.pc.name}`)
                  }}
                  onOpenFullScreen={() => pushOverlay({ type: 'pc-screen' })}
                  onReconnect={() => {
                    handleUpdatePc({ connected: true })
                    showToast(`Connected to ${state.pc.name}`)
                  }}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'air-mouse' && (
                <AirMouseScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  remote={phase4.remote}
                  onSelectMode={(mode) => {
                    if (mode === 'touchpad') replaceOverlay({ type: 'remote' })
                    else if (mode === 'present') replaceOverlay({ type: 'present' })
                  }}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onSendCommand={(_cmd, label) => showToast(`${label} sent`)}
                  onOpenFullScreen={() => pushOverlay({ type: 'pc-screen' })}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'present' && (
                <PresentScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  remote={phase4.remote}
                  onSelectMode={(mode) => {
                    if (mode === 'touchpad') replaceOverlay({ type: 'remote' })
                    else if (mode === 'air-mouse') replaceOverlay({ type: 'air-mouse' })
                  }}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onEndPresentation={() => pushOverlay({ type: 'confirm', action: 'end-present' })}
                  onOpenFullScreen={() => pushOverlay({ type: 'pc-screen' })}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'pc-screen' && (
                <PCScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  session={phase4.session}
                  remote={phase4.remote}
                  metrics={phase4.metrics}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onUpdateMetrics={(patch) => {
                    commitPhase4((prev) => ({ ...prev, metrics: { ...prev.metrics, ...patch } }))
                    if (typeof patch.volume === 'number') handleUpdatePc({ volume: patch.volume })
                  }}
                  onSendCommand={(_cmd, label) => showToast(`${label} on ${state.pc.name}`)}
                  onRequestPowerAction={(actionKey) => {
                    const map = { 'sleep-pc': 'sleep', 'shutdown-pc': 'shutdown' }
                    pushOverlay({ type: 'confirm', action: map[actionKey] || 'sleep' })
                  }}
                  onReconnect={() => handleUpdatePc({ connected: true })}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {(overlay.type === 'deck' ||
                overlay.type === 'deck-apps' ||
                overlay.type === 'deck-stream' ||
                overlay.type === 'deck-system') && (
                <DeckScreen
                  group={
                    overlay.type === 'deck'
                      ? 'main'
                      : overlay.type.replace('deck-', '')
                  }
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  session={phase4.session}
                  metrics={phase4.metrics}
                  mirror={phase4.mirror}
                  deckGroups={currentDeckGroups}
                  appWindows={phase4.appWindows}
                  onSelectGroup={(nextGroup) => {
                    const targetType = nextGroup === 'main' ? 'deck' : `deck-${nextGroup}`
                    replaceOverlay({ type: targetType })
                  }}
                  onOpenEditDeck={(group) => pushOverlay({ type: 'edit-deck', group })}
                  onTileCommand={handleDeckTileCommand}
                  onVolumeChange={(vol) => {
                    commitPhase4((prev) => ({
                      ...prev,
                      metrics: { ...prev.metrics, volume: vol },
                    }))
                    handleUpdatePc({ volume: vol })
                  }}
                  onStreamSliderChange={(field, val) =>
                    commitPhase4((prev) => ({
                      ...prev,
                      metrics: { ...prev.metrics, [field]: val },
                    }))
                  }
                  onBack={popOverlay}
                />
              )}

              {overlay.type === 'edit-deck' && (
                <EditDeckScreen
                  pcName={state.pc.name}
                  initialGroup={overlay.group || 'main'}
                  deckGroups={currentDeckGroups}
                  onSaveDeckGroups={(nextGroups) => {
                    commitPhase4((prev) => ({
                      ...prev,
                      deckByPc: {
                        ...(prev.deckByPc || {}),
                        [pcDeckKey]: nextGroups,
                      },
                    }))
                    showToast(`Saved Deck layout for ${state.pc.name}`)
                  }}
                  onRequestResetGroup={(group) =>
                    pushOverlay({ type: 'confirm', action: 'reset-deck', meta: { group } })
                  }
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'gamepad' && (
                <GamepadScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  session={phase4.session}
                  onBack={popOverlay}
                />
              )}

              {overlay.type === 'desk' && (
                <DeskScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  session={phase4.session}
                  metrics={phase4.metrics}
                  deskDimmed={Boolean(phase4.deskDimmed)}
                  onWakePc={() => handleDeckTileCommand({ id: 'wake', label: 'Wake', cmd: 'sys.wake' })}
                  onToggleMedia={() =>
                    handleDeckTileCommand({ id: 'play', label: 'Play', cmd: 'media.playPause' })
                  }
                  onToggleDim={() =>
                    commitPhase4((prev) => ({ ...prev, deskDimmed: !prev.deskDimmed }))
                  }
                  onExit={popOverlay}
                />
              )}

              {overlay.type === 'banking' && (
                <BankingScreen
                  banking={phase4.banking}
                  onUpdateBanking={(patch) =>
                    commitPhase4((prev) => ({
                      ...prev,
                      banking: { ...prev.banking, ...patch },
                    }))
                  }
                  onSyncPhase3Banking={(val) =>
                    commitPhase3((prev) => ({ ...prev, bankingPause: val }))
                  }
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'apps' && (
                <AppsScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  bankingActive={bankingPausedNow}
                  appWindows={phase4.appWindows}
                  onToggleWindow={handleToggleAppWindow}
                  onBack={popOverlay}
                />
              )}

              {overlay.type === 'settings' && (
                <SettingsScreen
                  pc={state.pc}
                  permsSummary={permsSummary}
                  providersSummary={providersMeta.summary}
                  providerError={providersMeta.hasError}
                  tasksState={tasksStatusText}
                  pcPhoneToggles={phase5.pcPhoneToggles}
                  onBack={popOverlay}
                  onOpenRoute={(targetType) => pushOverlay({ type: targetType })}
                  onOpenPairing={handleOpenPairing}
                  onTogglePcPhoneMaster={(enabled) =>
                    commitPhase5((prev) => ({
                      ...prev,
                      pcPhoneToggles: {
                        ...prev.pcPhoneToggles,
                        enabled,
                        capabilities: enabled
                          ? prev.pcPhoneToggles.capabilities
                          : Object.fromEntries(
                              Object.entries(prev.pcPhoneToggles.capabilities).map(([k, v]) => [
                                k,
                                { ...v, enabled: false },
                              ])
                            ),
                      },
                    }))
                  }
                  onTogglePcPhoneCapability={(capKey, enabled, permissionOverride) =>
                    commitPhase5((prev) => ({
                      ...prev,
                      pcPhoneToggles: {
                        ...prev.pcPhoneToggles,
                        capabilities: {
                          ...prev.pcPhoneToggles.capabilities,
                          [capKey]: {
                            ...prev.pcPhoneToggles.capabilities[capKey],
                            enabled,
                            ...(permissionOverride ? { permission: permissionOverride } : {}),
                          },
                        },
                      },
                    }))
                  }
                  onRevokeAllPcPhoneToggles={() =>
                    commitPhase5((prev) => ({
                      ...prev,
                      pcPhoneToggles: {
                        ...prev.pcPhoneToggles,
                        enabled: false,
                        capabilities: Object.fromEntries(
                          Object.entries(prev.pcPhoneToggles.capabilities).map(([k, v]) => [
                            k,
                            { ...v, enabled: false },
                          ])
                        ),
                      },
                    }))
                  }
                  onToast={showToast}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'doctor' && (
                <DoctorScreen
                  pcConnected={state.pc.connected}
                  networkOnline={networkOnline}
                  transport={phase4.session?.transport || 'direct'}
                  doctorState={phase5.doctor}
                  onUpdateDoctor={(patch) =>
                    commitPhase5((prev) => {
                      const nextDoctor = { ...prev.doctor, ...patch }
                      const resetUsbOnly =
                        prev.shortcuts?.usbOnlyActive && nextDoctor.usbState !== 'authorized'
                      return {
                        ...prev,
                        doctor: nextDoctor,
                        ...(resetUsbOnly
                          ? { shortcuts: { ...prev.shortcuts, usbOnlyActive: false } }
                          : {}),
                      }
                    })
                  }
                  onBack={popOverlay}
                  onOpenRoute={(targetType) => pushOverlay({ type: targetType })}
                  onReconnect={() => pushOverlay({ type: 'disconnected' })}
                  onToast={showToast}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'settings-notifications' && (
                <NotificationsScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  bankingActive={bankingPausedNow}
                  notificationsState={phase5.notifications}
                  activeCall={phase3.activeCall}
                  onUpdateNotifications={(patch) =>
                    commitPhase5((prev) => ({
                      ...prev,
                      notifications: { ...prev.notifications, ...patch },
                    }))
                  }
                  onBack={popOverlay}
                  onOpenFiles={() => pushOverlay({ type: 'files' })}
                  onOpenCalls={() => pushOverlay({ type: 'calls' })}
                  onOpenDisconnected={() => pushOverlay({ type: 'disconnected' })}
                  onSendClipboardConfirmed={() => {
                    const nextClips = appendClip(phase3.clips, {
                      id: `clip-${Date.now()}`,
                      type: 'text',
                      preview: `Synced snippet to ${state.pc.name}`,
                      fullValue: `Synced snippet to ${state.pc.name}`,
                      sourceDevice: 'phone',
                      direction: 'phone-to-pc',
                      timeLabel: 'Text, from phone, now',
                      pinned: false,
                      sensitive: false,
                      createdAt: Date.now(),
                    })
                    commitPhase3((prev) => ({ ...prev, clips: nextClips }))
                    persistEncryptedClips(nextClips)
                    showToast({ message: `Clipboard sent to ${state.pc.name}`, tone: 'success' })
                  }}
                  onApproveUnlock={() =>
                    commitPhase5((prev) => ({
                      ...prev,
                      notifications: {
                        ...prev.notifications,
                        activeUnlockRequest: { ...prev.notifications.activeUnlockRequest, pending: false },
                      },
                    }))
                  }
                  onToast={showToast}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'settings-shortcuts' && (
                <ShortcutsScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  bankingActive={bankingPausedNow}
                  shortcutsState={phase5.shortcuts}
                  doctorState={phase5.doctor}
                  onUpdateShortcuts={(patch) =>
                    commitPhase5((prev) => ({
                      ...prev,
                      shortcuts: { ...prev.shortcuts, ...patch },
                    }))
                  }
                  onOpenPairing={handleOpenPairing}
                  onOpenClipboardConfirm={() => {
                    showToast({ message: `Clipboard sent to ${state.pc.name}`, tone: 'success' })
                  }}
                  onOpenPcActionConfirm={(act) => pushOverlay({ type: 'confirm', action: act })}
                  onBack={popOverlay}
                  onToast={showToast}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'settings-account' && (
                <AccountSettingsScreen
                  selectedModelId={state.selectedModelId}
                  availableModels={ASK_MODELS}
                  onSelectModel={(modelId) => commitState((prev) => ({ ...prev, selectedModelId: modelId }))}
                  onProviderStateChange={(meta) => setProvidersMeta(meta)}
                  onRequestRemoveProvider={(prov, onDone) => {
                    pushOverlay({
                      type: 'confirm',
                      action: 'remove-provider-key',
                      meta: { providerName: prov.name, secretKey: prov.secretKey, onDone },
                    })
                  }}
                  onOpenSetup={() => pushOverlay({ type: 'gemini' })}
                  onBack={popOverlay}
                  onToast={showToast}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'settings-library' && (
                <LibrarySettingsScreen
                  libraryPrefs={phase5.libraryPrefs}
                  savedCountTotal={state.savedCountTotal}
                  collectionsCount={state.collections.length}
                  networkOnline={networkOnline}
                  onUpdateLibraryPrefs={(patch) =>
                    commitPhase5((prev) => ({
                      ...prev,
                      libraryPrefs: { ...prev.libraryPrefs, ...patch },
                    }))
                  }
                  onSyncNow={() => commitState((prev) => ({ ...prev, syncedLabel: 'Synced just now' }))}
                  onOpenCollections={() => {
                    setOverlay(null)
                    switchTab('library')
                  }}
                  onRequestClearCache={(sizeLabel) =>
                    pushOverlay({ type: 'confirm', action: 'clear-library-cache', meta: { sizeLabel } })
                  }
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'settings-tasks' && (
                <TasksSettingsScreen
                  todoConnected={permsSummary.todoConnected}
                  tasksPrefs={phase5.tasksPrefs}
                  onUpdateTasksPrefs={(patch) =>
                    commitPhase5((prev) => ({
                      ...prev,
                      tasksPrefs: { ...prev.tasksPrefs, ...patch },
                    }))
                  }
                  onConnectTodo={() => {
                    setOnboardingState((prev) => {
                      const next = { ...prev, todoConnected: true }
                      saveOnboardingState(next)
                      return next
                    })
                  }}
                  onRequestDisconnectTodo={() => pushOverlay({ type: 'confirm', action: 'disconnect-todo' })}
                  onBack={popOverlay}
                  onToast={showToast}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'settings-pc' && (
                <PairedPcSettingsScreen
                  pc={state.pc}
                  pcDetail={phase5.pcDetail}
                  onWakePc={() => handleDeckTileCommand({ id: 'wake', label: 'Wake', cmd: 'sys.wake' })}
                  onRenamePc={(nextName) => handleUpdatePc({ name: nextName })}
                  onRequestUnpair={() => pushOverlay({ type: 'confirm', action: 'unpair-pc' })}
                  onOpenPairing={handleOpenPairing}
                  onBack={popOverlay}
                  onToast={showToast}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'settings-appearance' && (
                <AppearanceSettingsScreen
                  appearance={phase5.appearance}
                  onUpdateAppearance={(patch) =>
                    commitPhase5((prev) => ({
                      ...prev,
                      appearance: { ...prev.appearance, ...patch },
                    }))
                  }
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'help-hub' && (
                <HelpHubScreen
                  onBack={popOverlay}
                  onOpenRoute={(targetType) => pushOverlay({ type: targetType })}
                />
              )}

              {overlay.type === 'help-states' && (
                <StatesArticleScreen
                  onBack={popOverlay}
                  onOpenRoute={(targetType) => pushOverlay({ type: targetType })}
                  reducedMotion={reducedMotion}
                />
              )}

              {overlay.type === 'help-usb' && (
                <UsbHelpScreen
                  onBack={popOverlay}
                  onOpenDoctor={popOverlay}
                />
              )}
            </motion.div>
          )}
        </AnimatePresence>

        <Phase5ToastHost
          toast={toast}
          onDismiss={() => setToast(null)}
          reducedMotion={reducedMotion}
        />
      </div>
    </MotionConfig>
  )
}
