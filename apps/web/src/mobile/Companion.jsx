import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App } from '@capacitor/app'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { BookOpen, CheckCircle2, Home, Plus, Sparkles } from 'lucide-react'
import { api, getApiOrigin } from '../api.js'
import AppButton from '../components/ui/AppButton.jsx'
import { storedIdentity } from '../lib/credentials.js'
import { safeStorage } from '../lib/storage.js'
import { getTransportManager } from '../lib/sync/transportManager.js'
import { addLinkNetworkListener, ensureLinkTunnel, getCachedTunnelUrl, refreshLinkStatus, stopLinkTunnel } from '../lib/phone/link.js'
import { addPermissionListener, stopRelay } from '../lib/phone/native.js'
import {
  captureRemoteScreenshot,
  consumePendingNativeRoute,
  dialLiveNumber,
  dispatchRemoteCommand,
  downloadPcFileToPhone,
  disconnectFromPc,
  ensureNativePhoneRelayRunning,
  isManuallyDisconnected,
  pollReconnectRequest,
  respondReconnectRequest,
  setManualDisconnect,
  executeNativePhoneOp,
  extractStatusMetrics,
  fetchLiveCallRecents,
  fetchLiveClips,
  fetchLiveContacts,
  fetchLiveNotifications,
  fetchLivePcApps,
  fetchLivePhotosMeta,
  fetchLiveSmsMessages,
  fetchLiveSmsThreads,
  fetchLiveTimeline,
  fetchRemoteFilesQueue,
  fetchSharedFolder,
  getNativeCapabilities,
  getRemoteTransferThumbUrl,
  hydratePhase2Snapshot,
  hydratePhase5Snapshot,
  isLiveBackendAvailable,
  normalizeLibraryList,
  normalizeMediaPayload,
  normalizeRadiosPayload,
  normalizeTaskRow,
  openNativePermissionSettings,
  prefetchRemoteAssets,
  probePcReconnect,
  readPhoneClipboardText,
  reconnectRemoteSocket,
  requestFeaturePermissions,
  requestPcWake,
  saveMobileCaptureToLibrary,
  sendGamepadState,
  sendLiveSms,
  sendNativePhotoToPc,
  sendPhoneCameraFrame,
  sendRemoteWsOrRest,
  stopPhoneCameraStream,
  subscribeRemoteSyncEvents,
  syncAppearanceToBackend,
  syncPcControl,
  triggerLiveLibrarySync,
  triggerLiveTasksSync,
  triggerPowerAction,
  triggerRingPc,
  unpairFromBackend,
  updateNativePanelNotification,
  uploadFileToPc,
} from './liveBridge.js'
import {
  replaySpeakerAudio,
  setMicOn,
  setPlayPhoneSoundOnPc,
  setSpeakerOn,
} from './audioBridge.js'
import { consumePendingTab } from './tabNav.js'
import { loadOnboardingState, saveOnboardingState } from './onboarding/onboardingState.js'
import OnbPermissions from './onboarding/OnbPermissions.jsx'
import OnbGemini from './onboarding/OnbGemini.jsx'
import { getSecureKey, removeSecureKey } from './secureStorage.js'
import {
  ASK_MODELS,
  getPermissionsSummary,
  loadLivePhase2State,
  saveLivePhase2State,
} from './phase2/phase2Data.js'
import HomeTab from './phase2/HomeTab.jsx'
import AskTab from './phase2/AskTab.jsx'
import TasksTab from './phase2/TasksTab.jsx'
import ConfirmScreen from './phase2/ConfirmScreen.jsx'
import SearchScreen from './phase2/SearchScreen.jsx'
import NewCollectionSheet from './phase2/NewCollectionSheet.jsx'
import AddTaskSheet from './phase2/AddTaskSheet.jsx'
import MobileLibrary from './views/MobileLibrary.jsx'
import MobileLibraryItem from './views/MobileLibraryItem.jsx'
import MobileAskLibrary from './views/MobileAskLibrary.jsx'
import { resumePendingPipelineItems } from './capturePipeline.js'
import './phase2/phase2.css'
import './phase3/phase3.css'
import './phase4/phase4.css'
import './phase5/phase5.css'
import './phase5/mobileMotion.css'
import {
  getBackdropRecessVariants,
  getOverlayVariants,
  getTabSlideVariants,
  isReducedMotionActive,
  M_EASE_CUSTOM,
  M_SPRING_PILL,
  triggerHaptic,
} from './motionTokens.js'
import {
  applyAppearanceToDocument,
  DEFAULT_ACCOUNTS_PROVIDERS,
  loadLivePhase5State,
  saveLivePhase5State,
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
  loadLivePhase4State,
  PHASE4_MAX_APP_WINDOWS,
  resetDeckGroup,
  resolveCommandOutcome,
  saveLivePhase4State,
} from './phase4/phase4Data.js'
import { CameraScreen } from './phase4/CameraScreen.jsx'
import { ScannerScreen } from './phase4/ScannerScreen.jsx'
import { MirrorScreen } from './phase4/MirrorScreen.jsx'
import { RemoteScreen } from './phase4/RemoteScreen.jsx'
import { RemotePcScreen } from './phase4/RemotePcScreen.jsx'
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
  loadLivePhase3State,
  persistEncryptedClips,
  saveLivePhase3State,
  togglePinnedFolder,
} from './phase3/phase3Data.js'
import {
  cancel as cancelTransfer,
  drainOfflineQueue,
  enqueue as enqueueTransfer,
  formatBytes as formatTransferBytes,
  getTransferSummary,
  loadLiveTransferQueue,
  pause as pauseTransfer,
  resume as resumeTransfer,
  retry as retryTransfer,
  saveLiveTransferQueue,
  tickTransfer,
} from './phase3/transferEngine.js'
import DisconnectedScreen from './phase3/DisconnectedScreen.jsx'
import ClipboardScreen from './phase3/ClipboardScreen.jsx'
import FilesScreen from './phase3/FilesScreen.jsx'
import FilesPCScreen from './phase3/FilesPCScreen.jsx'
import SharedFolderScreen from './phase3/SharedFolderScreen.jsx'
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
  shared: '/pc/shared',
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
  'remote-screen': '/pc/remote/screen',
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
  if (path === '/pc/shared') return { tab: 'home', stack: [{ type: 'shared' }] }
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
  if (path === '/pc/remote/air-mouse') return { tab: 'home', stack: [{ type: 'air-mouse' }] }
  if (path === '/pc/remote/present') return { tab: 'home', stack: [{ type: 'present' }] }
  if (path === '/pc/remote/screen') return { tab: 'home', stack: [{ type: 'remote-screen' }] }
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

const REMOTE_MODE_ORDER = { remote: 0, 'air-mouse': 1, present: 2, 'remote-screen': 3 }
const FILE_SIBLING_ORDER = { files: 0, shared: 1, 'files-pc': 2, nearby: 3 }
const DECK_OVERLAY_TYPES = new Set(['deck', 'deck-apps', 'deck-stream', 'deck-system'])
const LIFT_OVERLAYS = new Set(['confirm', 'add-task', 'new-collection', 'gemini'])

function overlayRenderKey(overlay) {
  if (!overlay) return ''
  if (DECK_OVERLAY_TYPES.has(overlay.type)) return 'deck'
  return `${overlay.type}:${overlay.itemId || overlay.conversationId || overlay.action || ''}`
}

function siblingOverlayMotion(prev, next) {
  if (!prev || !next || prev.type === next.type) return null
  if (
    REMOTE_MODE_ORDER[prev.type] !== undefined &&
    REMOTE_MODE_ORDER[next.type] !== undefined
  ) {
    return {
      kind: 'mode',
      dir: Math.sign(REMOTE_MODE_ORDER[next.type] - REMOTE_MODE_ORDER[prev.type]) || 1,
    }
  }
  if (
    FILE_SIBLING_ORDER[prev.type] !== undefined &&
    FILE_SIBLING_ORDER[next.type] !== undefined
  ) {
    return {
      kind: 'soft',
      dir: Math.sign(FILE_SIBLING_ORDER[next.type] - FILE_SIBLING_ORDER[prev.type]) || 1,
    }
  }
  return null
}

/* Compare the previous and next overlay stacks so entering and exiting
   surfaces each get the motion their role calls for:
   - Remote modes cross laterally in segmented-control order, never a push.
   - File siblings cross through in tab order.
   - Hierarchical push/pop slides with covered parallax (true reverses).
   - Modals and forms lift from context, and the context swaps beneath them. */
function describeOverlayMotion(prevStack, nextStack) {
  const prev = prevStack[prevStack.length - 1] || null
  const next = nextStack[nextStack.length - 1] || null
  if (!prev && !next) return { enter: null, exit: null }
  if (!next) {
    return {
      enter: null,
      exit: { kind: LIFT_OVERLAYS.has(prev.type) ? 'lift' : 'stack', dir: -1 },
    }
  }
  if (!prev) {
    return {
      enter: { kind: LIFT_OVERLAYS.has(next.type) ? 'lift' : 'stack', dir: 1 },
      exit: null,
    }
  }
  const sibling = siblingOverlayMotion(prev, next)
  if (sibling) return { enter: sibling, exit: sibling }
  if (nextStack.length > prevStack.length) {
    return {
      enter: { kind: LIFT_OVERLAYS.has(next.type) ? 'lift' : 'stack', dir: 1 },
      exit: LIFT_OVERLAYS.has(next.type)
        ? { kind: 'swap', dir: 1 }
        : { kind: 'stack', dir: 1 },
    }
  }
  if (nextStack.length < prevStack.length) {
    if (LIFT_OVERLAYS.has(prev.type)) {
      return { enter: { kind: 'swap', dir: 1 }, exit: { kind: 'lift', dir: -1 } }
    }
    return {
      enter: { kind: 'stack', dir: -1 },
      exit: { kind: 'stack', dir: -1 },
    }
  }
  return {
    enter: { kind: 'swap', dir: 1 },
    exit: { kind: 'swap', dir: 1 },
  }
}

export default function Companion({ onUnpair, onOpenPairing }) {
  const initialRoute = useMemo(() => resolveInitialRoute(), [])
  const [tab, setTab] = useState(initialRoute.tab)
  const [tabDir, setTabDir] = useState(1)
  const [noPcPreview, setNoPcPreview] = useState(Boolean(initialRoute.forceNoPc))
  const [overlayStack, setOverlayStack] = useState(initialRoute.stack)
  const manualDisconnectRef = useRef(isManuallyDisconnected())
  const tmRef = useRef(null)
  const overlayStackRef = useRef(initialRoute.stack)
  const [overlayMotion, setOverlayMotion] = useState(() =>
    describeOverlayMotion([], initialRoute.stack)
  )
  const overlay = overlayStack[overlayStack.length - 1] || null
  const [state, setState] = useState(() => {
    const initial = loadLivePhase2State()
    if (isManuallyDisconnected()) {
      return {
        ...initial,
        pc: { ...initial.pc, connected: false, sharingScreen: false },
      }
    }
    return initial
  })
  const [phase3, setPhase3] = useState(() => loadLivePhase3State(state.pc?.name || 'Desktop PC'))
  const [phase4, setPhase4] = useState(() => loadLivePhase4State())
  const [phase5, setPhase5] = useState(() => loadLivePhase5State())
  const [transferQueue, setTransferQueue] = useState(() => loadLiveTransferQueue())
  const [onboardingState, setOnboardingState] = useState(() => loadOnboardingState())
  const [toast, setToast] = useState(null)
  const [networkOnline, setNetworkOnline] = useState(() =>
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true
  )
  const [providersMeta, setProvidersMeta] = useState({ summary: 'Gemini, Composio, models', hasError: false })
  const [libraryOverlayOpen, setLibraryOverlayOpen] = useState(false)
  const [screenshotPreview, setScreenshotPreview] = useState(null)
  const [reconnectPrompt, setReconnectPrompt] = useState(null)

  useEffect(() => {
    try {
      resumePendingPipelineItems()
    } catch {}
  }, [])

  const commitPhase4 = useCallback((updater) => {
    setPhase4((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      saveLivePhase4State(next)
      return next
    })
  }, [])

  const commitPhase5 = useCallback((updater) => {
    setPhase5((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      saveLivePhase5State(next)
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

  const commitOverlayStack = useCallback(
    (nextStack, routeOverlay = nextStack[nextStack.length - 1] || null) => {
      const prevStack = overlayStackRef.current
      overlayStackRef.current = nextStack
      setOverlayMotion(describeOverlayMotion(prevStack, nextStack))
      setOverlayStack(nextStack)
      syncRoutePath(routeOverlay || null, tab)
    },
    [syncRoutePath, tab]
  )

  const seenTransferStatesRef = useRef(new Map())
  const panelSigRef = useRef('')

  // Sync live PC media playback + active transfer progress into Android's notification shade
  useEffect(() => {
    const activeJobs = (transferQueue || []).filter((j) => j && (j.status === 'working' || j.status === 'queued'))
    const workingJob = activeJobs.find((j) => j.status === 'working') || activeJobs[0] || null
    let avgPct = 0
    if (activeJobs.length > 0) {
      avgPct = Math.round(activeJobs.reduce((sum, j) => sum + Number(j.progress || 0), 0) / activeJobs.length)
    }
    const txSub = workingJob
      ? activeJobs.length === 1
        ? `${formatTransferBytes(workingJob.transferredBytes || 0)} / ${formatTransferBytes(workingJob.size || 0)}${workingJob.rate ? ` · ${workingJob.rate}` : ''}`
        : `${workingJob.fileName} (${workingJob.progress || 0}%) · ${activeJobs.length} queued`
      : ''

    // Detect newly completed or failed transfers once for Android completion alerts
    let finishedNotice = null
    const seen = seenTransferStatesRef.current
    if (seen.size === 0 && Array.isArray(transferQueue)) {
      for (const j of transferQueue) {
        if (j?.id) seen.set(j.id, j.status)
      }
    } else if (Array.isArray(transferQueue)) {
      for (const j of transferQueue) {
        if (!j?.id) continue
        const prevStatus = seen.get(j.id)
        seen.set(j.id, j.status)
        if (prevStatus && prevStatus !== j.status && (j.status === 'complete' || j.status === 'failed')) {
          finishedNotice = {
            fileName: j.fileName || 'File transfer',
            ok: j.status === 'complete',
            detail: j.status === 'complete'
              ? (j.direction === 'pc-to-phone' ? 'Saved to phone Downloads' : `Saved to ${state.pc?.name || 'PC'} Transfers`)
              : (j.error || 'Transfer failed — tap to retry'),
          }
        }
      }
    }

    const connMode = phase3.connection?.mode
    const transportLabel = !state.pc?.connected
      ? 'Reconnecting'
      : connMode === 'tunnel'
        ? 'Tunnel'
        : 'Wi-Fi'

    const m = state.pc?.media
    const mediaPayload = m && m.title
      ? {
          status: m.playing ? 'Playing' : 'Paused',
          title: m.title || '',
          artist: m.artist || '',
          album: m.album || '',
          app_name: m.appName || m.siteName || '',
          player_id: m.playerId || '',
          artwork_url: m.artworkUrl || m.siteIconUrl || '',
          art_key: m.artKey || m.artworkUrl || '',
          duration: m.durationSec || 0,
          position: m.positionSec || 0,
        }
      : { status: 'Stopped', title: '' }

    const sig = JSON.stringify([
      Boolean(state.pc?.connected),
      state.pc?.name || '',
      transportLabel,
      activeJobs.length,
      workingJob?.fileName || '',
      avgPct,
      mediaPayload.status,
      mediaPayload.title,
      mediaPayload.artist,
      mediaPayload.artwork_url,
    ])
    if (sig === panelSigRef.current && !finishedNotice) return
    panelSigRef.current = sig
    updateNativePanelNotification({
      connected: Boolean(state.pc?.connected),
      pcName: state.pc?.name || 'Paired PC',
      transportLabel,
      transferActiveCount: activeJobs.length,
      transferLabel: workingJob?.fileName || '',
      transferSubtitle: txSub,
      transferProgressPct: avgPct,
      transferIndeterminate: Boolean(activeJobs.length > 0 && avgPct <= 0),
      media: mediaPayload,
      ...(finishedNotice ? { transferFinished: finishedNotice } : {}),
    })
  }, [transferQueue, state.pc?.connected, state.pc?.name, state.pc?.media, phase3.connection?.mode])

  // Open target overlay when tapping a notification action (Transfers / Media / Home)
  useEffect(() => {
    const routePath = (rawPath) => {
      const clean = String(rawPath || '').toLowerCase()
      if (!clean || clean === '/') {
        setTab('home')
        commitOverlayStack([])
        return
      }
      if (clean === '/pc/files' || clean === '/pc/transfers') {
        setTab('home')
        commitOverlayStack([{ type: 'files' }])
      } else if (clean === '/pc/remote' || clean === '/pc/media') {
        setTab('home')
        commitOverlayStack([{ type: 'remote' }])
      }
    }
    const onOpenRoute = (ev) => {
      if (ev?.detail?.path) routePath(ev.detail.path)
    }
    window.addEventListener('amethyst:openRoute', onOpenRoute)
    consumePendingNativeRoute().then((p) => {
      if (p) routePath(p)
    })
    return () => window.removeEventListener('amethyst:openRoute', onOpenRoute)
  }, [commitOverlayStack])

  const setOverlay = useCallback(
    (next) => {
      const prev = overlayStackRef.current
      const resolved = typeof next === 'function' ? next(prev[prev.length - 1] || null) : next
      const nextStack = resolved ? [resolved] : []
      commitOverlayStack(nextStack, resolved || null)
    },
    [commitOverlayStack]
  )

  const pushOverlay = useCallback(
    (next) => {
      const nextStack = [...overlayStackRef.current, next]
      commitOverlayStack(nextStack, next)
    },
    [commitOverlayStack]
  )

  const replaceOverlay = useCallback(
    (next) => {
      const prev = overlayStackRef.current
      const nextStack = prev.length > 0 ? [...prev.slice(0, -1), next] : [next]
      commitOverlayStack(nextStack, next)
    },
    [commitOverlayStack]
  )

  const popOverlay = useCallback(() => {
    const prev = overlayStackRef.current
    const nextStack = prev.slice(0, -1)
    commitOverlayStack(nextStack)
  }, [commitOverlayStack])

  /* Remote modes (Touchpad / Air mouse / Present / Screen) are siblings, not
     hierarchy: switching replaces the current mode and closing returns to the
     screen that opened the remote session. */
  const selectRemoteMode = useCallback(
    (mode) => {
      const targetType =
        mode === 'touchpad' ? 'remote' : mode === 'screen' ? 'remote-screen' : mode
      if (REMOTE_MODE_ORDER[targetType] === undefined) return
      const prev = overlayStackRef.current
      const top = prev[prev.length - 1]
      if (!top || top.type === targetType) return
      const below = prev[prev.length - 2]
      if (below && REMOTE_MODE_ORDER[below.type] !== undefined) {
        const nextOverlay = { type: targetType }
        commitOverlayStack([...prev.slice(0, -2), nextOverlay], nextOverlay)
        return
      }
      replaceOverlay({ type: targetType })
    },
    [commitOverlayStack, replaceOverlay]
  )

  const lastToastRef = useRef({ eventId: null, ts: 0 })
  const shellRef = useRef(null)
  const lastLocalVolumeAtRef = useRef(0)
  const scrollPositionsRef = useRef({})
  const liveTransferAssetsRef = useRef(new Map())
  const runPhase3HydrationRef = useRef(null)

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

  const commitTransfers = useCallback((updater) => {
    setTransferQueue((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      saveLiveTransferQueue(next)
      return next
    })
  }, [])

  const mergeRemoteTransferFiles = useCallback(
    (remoteList) => {
      if (!Array.isArray(remoteList) || remoteList.length === 0) return
      const byName = new Map(remoteList.map((f) => [f.remoteName || f.fileName, f]))
      commitTransfers((prev) => {
        const updated = prev.map((job) => {
          const match = byName.get(job.remoteName || job.fileName)
          if (!match) return job
          return {
            ...job,
            size: match.size || job.size,
            transferredBytes: job.status === 'complete' ? (match.size || job.size) : job.transferredBytes,
            ext: match.ext || job.ext,
            mime: match.mime || job.mime,
            kind: match.kind || job.kind,
            remoteName: match.remoteName || job.remoteName || job.fileName,
            thumbUrl: match.thumbUrl || job.thumbUrl,
          }
        })
        const existingNames = new Set(updated.map((j) => j.remoteName || j.fileName))
        const newRemote = remoteList.filter((f) => !existingNames.has(f.remoteName || f.fileName))
        return newRemote.length > 0 ? [...newRemote, ...updated] : updated
      })
    },
    [commitTransfers]
  )

  // Poll for PC-initiated reconnect requests whenever PC is disconnected
  useEffect(() => {
    if (state.pc.connected || reconnectPrompt) return undefined
    let active = true
    const check = async () => {
      if (!active) return
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      const req = await pollReconnectRequest().catch(() => null)
      if (active && req?.pending && req?.request_id) {
        setReconnectPrompt({
          requestId: req.request_id,
          pcName: req.pc_name || state.pc.name || 'Desktop PC',
          origin: req.origin || '',
        })
      }
    }
    check()
    const timer = setInterval(check, 1000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [state.pc.connected, state.pc.name, reconnectPrompt])

  // Hydrate Phase 2 state (PC status, Library, Tasks, Conversations) from live backend when reachable
  useEffect(() => {
    let active = true
    let lastTmPath = 'offline'
    const tm = getTransportManager({
      getHostUrl: () => {
        const pc = safeStorage.getItem('amethyst.pc_host') || ''
        if (pc && (!pc.includes('127.0.0.1') || pc === 'http://127.0.0.1:8000')) return pc
        return storedIdentity()?.hostUrl || ''
      },
      getHostUrls: () => {
        const id = storedIdentity()
        let storedHosts = []
        try {
          const raw = JSON.parse(safeStorage.getItem('amethyst.pc_hosts') || '[]')
          if (Array.isArray(raw)) storedHosts = raw
        } catch {}
        return [
          safeStorage.getItem('amethyst.pc_host'),
          id?.hostUrl,
          ...(Array.isArray(id?.hosts) ? id.hosts : []),
          ...storedHosts,
        ].filter((u) => Boolean(u) && (!String(u).includes('127.0.0.1') || String(u) === 'http://127.0.0.1:8000'))
      },
      getTunnelUrl: () => getCachedTunnelUrl(),
      ensureTunnelUrl: () => ensureLinkTunnel(storedIdentity()?.linkEndpointId || '').then((r) => r?.tunnelUrl || ''),
      getTunnelStatus: () => refreshLinkStatus(),
      getToken: () => storedIdentity()?.token || '',
      onStateChange: (tmState) => {
        if (!active || manualDisconnectRef.current || isManuallyDisconnected()) return
        const prevPath = lastTmPath
        lastTmPath = tmState.path
        if (tmState.path === 'direct' && tmState.hostUrl) {
          const prevHost = safeStorage.getItem('amethyst.pc_host') || ''
          if (prevHost !== tmState.hostUrl) {
            safeStorage.setItem('amethyst.pc_host', tmState.hostUrl)
          }
          reconnectRemoteSocket({ force: prevPath !== 'direct' || prevHost !== tmState.hostUrl })
          if (prevPath !== 'direct') {
            handleUpdatePc({ connected: true })
            runHydration()
          }
          ensureNativePhoneRelayRunning({ activeHost: tmState.hostUrl }).then((res) => {
            if (active && !manualDisconnectRef.current && !isManuallyDisconnected() && res?.tunnelUrl && tm.getState().path !== 'direct') {
              tm.probe().catch(() => {})
            }
          })
        } else if (tmState.path === 'relayed' && tmState.hostUrl) {
          const prevHost = safeStorage.getItem('amethyst.pc_host') || ''
          if (prevHost !== tmState.hostUrl) {
            safeStorage.setItem('amethyst.pc_host', tmState.hostUrl)
          }
          ensureNativePhoneRelayRunning({ activeHost: tmState.hostUrl })
          reconnectRemoteSocket({ force: prevPath !== 'relayed' || prevHost !== tmState.hostUrl })
          if (prevPath !== 'relayed') {
            handleUpdatePc({ connected: true })
            runHydration()
          }
        } else if (tmState.path === 'offline' || tmState.path === 'standalone') {
          handleUpdatePc({ connected: false, sharingScreen: false })
        }
      },
    })
    tmRef.current = tm
    if (!manualDisconnectRef.current && !isManuallyDisconnected()) {
      tm.startAutoProbe(20000)
    }
    let netTimer = null
    let unsubNet = () => {}
    addLinkNetworkListener(() => {
      if (!active || manualDisconnectRef.current || isManuallyDisconnected()) return
      if (netTimer) clearTimeout(netTimer)
      netTimer = setTimeout(() => {
        if (active && !manualDisconnectRef.current && !isManuallyDisconnected()) tm.probe().catch(() => {})
      }, 450)
    }).then((fn) => {
      if (active) unsubNet = fn
      else fn?.()
    })
    if (!manualDisconnectRef.current && !isManuallyDisconnected()) {
      tm.waitForInitialProbe?.(1200).then((resolvedPath) => {
        if (!active || manualDisconnectRef.current || isManuallyDisconnected()) return
        if (resolvedPath !== 'direct' && resolvedPath !== 'relayed') {
          ensureNativePhoneRelayRunning().then((res) => {
            if (active && !manualDisconnectRef.current && !isManuallyDisconnected() && res?.tunnelUrl && tm.getState().path !== 'direct') {
              tm.probe().catch(() => {})
            }
          })
        }
      })
    }
    const runHydration = async () => {
      if (!isLiveBackendAvailable() || manualDisconnectRef.current || isManuallyDisconnected()) return
      try {
        const snap = await hydratePhase2Snapshot()
        if (!active || !snap?.ok || manualDisconnectRef.current || isManuallyDisconnected()) return
        setState((prev) => {
          const next = {
            ...prev,
            pc: snap.pc ? { ...prev.pc, ...snap.pc } : prev.pc,
            collections: Array.isArray(snap.collections) ? snap.collections : prev.collections,
            libraryItems: Array.isArray(snap.libraryItems) ? snap.libraryItems : prev.libraryItems,
            savedCountTotal:
              typeof snap.libraryCounts?.total === 'number'
                ? snap.libraryCounts.total
                : Array.isArray(snap.libraryItems)
                  ? snap.libraryItems.length
                  : prev.savedCountTotal,
            syncedLabel: snap.connected ? 'Synced just now' : prev.syncedLabel,
            tasks: Array.isArray(snap.tasks) ? snap.tasks : prev.tasks,
            chats: Array.isArray(snap.chats)
              ? snap.chats.map((remoteChat) => {
                  const cached = prev.chats.find((c) => c.id === remoteChat.id || c._remoteId === remoteChat._remoteId)
                  return {
                    ...remoteChat,
                    messages: remoteChat.messages.length > 0 ? remoteChat.messages : (cached?.messages || []),
                  }
                })
              : prev.chats,
          }
          saveLivePhase2State(next)
          return next
        })
        const statusMetrics = snap.metrics
        const pcSnap = snap.pc
        if (statusMetrics?.appDefaults || pcSnap?.media) {
          prefetchRemoteAssets({ appDefaults: statusMetrics?.appDefaults, media: pcSnap?.media })
        }
        if (statusMetrics || pcSnap) {
          setPhase4((prev) => ({
            ...prev,
            metrics: {
              ...prev.metrics,
              ...(statusMetrics || {}),
              ...(typeof pcSnap?.volume === 'number' ? { volume: pcSnap.volume } : {}),
              ...(typeof pcSnap?.muted === 'boolean' ? { pcMuted: pcSnap.muted } : {}),
              ...(typeof pcSnap?.micMuted === 'boolean' ? { pcMicMuted: pcSnap.micMuted } : {}),
              ...(typeof pcSnap?.media?.playing === 'boolean' ? { pcPlaying: pcSnap.media.playing } : {}),
            },
          }))
        }
        if (typeof snap.todoConnected === 'boolean') {
          setOnboardingState((prev) => {
            if (prev.todoConnected === snap.todoConnected) return prev
            const next = { ...prev, todoConnected: snap.todoConnected }
            saveOnboardingState(next)
            return next
          })
        }
      } catch {
        // Keep cached state offline
      }
    }
    runHydration()
    const applyPermissionsSnapshot = (rawCaps) => {
      if (!rawCaps || typeof rawCaps !== 'object') return
      const p = rawCaps.permissions && typeof rawCaps.permissions === 'object' ? rawCaps.permissions : rawCaps
      const hasAnyFlag =
        'notificationAccess' in p ||
        'notificationListenerConnected' in p ||
        'camera' in p ||
        'microphone' in p ||
        'media' in p
      if (!hasAnyFlag) return
      const granted = {
        notifications: Boolean(rawCaps.notificationListenerConnected || p.notificationListenerConnected || p.notificationAccess || rawCaps.notifications),
        camera: Boolean(p.camera),
        microphone: Boolean(p.microphone),
        photos_videos: Boolean(p.media),
        files: Boolean(p.allFiles || p.media),
        nearby_devices: Boolean(p.bluetooth),
        sms_contacts: Boolean(p.sms && p.contacts),
        phone_calls: Boolean(p.callLog || p.callPhone),
        battery: Boolean(p.battery),
        accessibility: Boolean(p.accessibility),
        usage_access: Boolean(p.usageAccess),
        wireless_debug: Boolean(p.wirelessDebug),
      }
      setOnboardingState((prev) => {
        let changed = false
        const nextPerms = (prev.permissions || []).map((item) => {
          if (!(item.key in granted)) return item
          const nextState = granted[item.key] ? 'allowed' : (item.key === 'wireless_debug' ? 'setup' : (item.state === 'denied' ? 'denied' : 'unasked'))
          if (item.state !== nextState) {
            changed = true
            return { ...item, state: nextState }
          }
          return item
        })
        if (!changed) return prev
        const next = { ...prev, permissions: nextPerms }
        saveOnboardingState(next)
        return next
      })
      if ('media' in p || 'mediaLimited' in p) {
        const nextPhotosAccess = p.media ? (p.mediaLimited ? 'limited' : 'allowed') : 'denied'
        setPhase3((prev) => {
          if (prev.photosAccess === nextPhotosAccess) return prev
          const next = { ...prev, photosAccess: nextPhotosAccess }
          saveLivePhase3State(next)
          return next
        })
      }
    }
    const refreshPhonePermissions = async (overrideCaps = null) => {
      try {
        if (overrideCaps) {
          applyPermissionsSnapshot(overrideCaps)
        }
        const caps = await getNativeCapabilities()
        if (active && caps?.native) {
          applyPermissionsSnapshot(caps)
        }
      } catch {
        // Ignore non-native environments
      }
    }
    refreshPhonePermissions()
    let unsubPerms = () => {}
    addPermissionListener((ev) => {
      if (!active) return
      refreshPhonePermissions(ev?.permissions || null)
      if (ev?.permissions?.phone === true && !manualDisconnectRef.current && !isManuallyDisconnected()) {
        ensureNativePhoneRelayRunning().catch(() => {})
      }
      runHydration()
      runPhase3HydrationRef.current?.()
    }).then((fn) => {
      if (active) unsubPerms = fn
      else fn?.()
    })
    const handleForegroundResume = () => {
      if (!active || manualDisconnectRef.current || isManuallyDisconnected()) return
      tm.probe().catch(() => {})
      ensureNativePhoneRelayRunning().catch(() => {})
      reconnectRemoteSocket()
      runHydration()
      refreshPhonePermissions()
    }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        handleForegroundResume()
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    let appStateHandle = null
    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        handleForegroundResume()
      }
    })
      .then((h) => {
        if (active) appStateHandle = h
        else h?.remove?.()
      })
      .catch(() => {})
    const unsubSync = subscribeRemoteSyncEvents((msg) => {
      if (!active) return
      const ev = msg?.event
      if (ev === 'permissions_updated') {
        if (msg?.data?.permissions?.phone === true && !manualDisconnectRef.current && !isManuallyDisconnected()) {
          ensureNativePhoneRelayRunning().catch(() => {})
        }
        refreshPhonePermissions()
        runHydration()
        runPhase3HydrationRef.current?.()
        return
      }
      if (ev === 'host_disconnect') {
        manualDisconnectRef.current = true
        setManualDisconnect(true)
        tmRef.current?.stopAutoProbe?.()
        handleUpdatePc({ connected: false, sharingScreen: false })
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'disconnected' },
        }))
        showToast(`Disconnected by ${state.pc.name || 'PC'}`)
        return
      }
      if (ev === 'host_revoked') {
        manualDisconnectRef.current = true
        tmRef.current?.stopAutoProbe?.()
        handleUpdatePc({ connected: false, sharingScreen: false })
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'disconnected' },
        }))
        setOverlay(null)
        showToast(`Unpaired by ${state.pc.name || 'PC'}`)
        onUnpair?.()
        return
      }
      if (manualDisconnectRef.current || isManuallyDisconnected()) return
      const data = msg?.data || {}
      if (ev === 'snapshot') {
        const mediaPatch = data.media ? normalizeMediaPayload(data.media) : null
        const radiosPatch = data.radios ? normalizeRadiosPayload(data.radios) : null
        const statusMetrics = extractStatusMetrics(data.status)
        const hostName = data.status?.host?.hostname
        const batteryCap = typeof data.status?.battery?.capacity === 'number' ? data.status.battery.capacity : undefined
        setState((prev) => {
          const next = {
            ...prev,
            pc: {
              ...prev.pc,
              connected: true,
              ...(hostName ? { name: hostName } : {}),
              ...(batteryCap !== undefined ? { battery: batteryCap } : {}),
              ...(mediaPatch || {}),
              ...(radiosPatch || {}),
            },
          }
          saveLivePhase2State(next)
          return next
        })
        setPhase4((prev) => ({
          ...prev,
          metrics: {
            ...prev.metrics,
            ...(statusMetrics || {}),
            ...(typeof mediaPatch?.volume === 'number' ? { volume: mediaPatch.volume } : {}),
            ...(typeof mediaPatch?.muted === 'boolean' ? { pcMuted: mediaPatch.muted } : {}),
            ...(typeof mediaPatch?.micMuted === 'boolean' ? { pcMicMuted: mediaPatch.micMuted } : {}),
            ...(typeof mediaPatch?.media?.playing === 'boolean' ? { pcPlaying: mediaPatch.media.playing } : {}),
          },
        }))
      } else if (ev === 'status_state') {
        const statusMetrics = extractStatusMetrics(data)
        if (statusMetrics?.appDefaults) {
          prefetchRemoteAssets({ appDefaults: statusMetrics.appDefaults })
        }
        const batteryCap = typeof data.battery?.capacity === 'number' ? data.battery.capacity : undefined
        if (batteryCap !== undefined) {
          setState((prev) => ({
            ...prev,
            pc: { ...prev.pc, connected: true, battery: batteryCap },
          }))
        }
        if (statusMetrics) {
          setPhase4((prev) => ({
            ...prev,
            metrics: { ...prev.metrics, ...statusMetrics },
          }))
        }
      } else if (ev === 'media_state' || (ev === 'media_changed' && data.result)) {
        const rawMedia = ev === 'media_state' ? data : (data.result?.players || data.result?.now_playing ? data.result : { ...data.result, volume: data.result?.volume })
        const mediaPatch = normalizeMediaPayload(rawMedia)
        if (mediaPatch) {
          if (mediaPatch.media) {
            prefetchRemoteAssets({ media: mediaPatch.media })
          }
          const ignoreRemoteVol = Date.now() - lastLocalVolumeAtRef.current < 350
          setState((prev) => {
            const next = {
              ...prev,
              pc: {
                ...prev.pc,
                ...mediaPatch,
                ...(ignoreRemoteVol ? { volume: prev.pc.volume } : {}),
                media: mediaPatch.players?.length || rawMedia?.title || rawMedia?.now_playing
                  ? mediaPatch.media
                  : prev.pc.media,
              },
            }
            saveLivePhase2State(next)
            return next
          })
          setPhase4((prev) => ({
            ...prev,
            metrics: {
              ...prev.metrics,
              ...(!ignoreRemoteVol && typeof mediaPatch.volume === 'number' ? { volume: mediaPatch.volume } : {}),
              ...(typeof mediaPatch.muted === 'boolean' ? { pcMuted: mediaPatch.muted } : {}),
              ...(typeof mediaPatch.micMuted === 'boolean' ? { pcMicMuted: mediaPatch.micMuted } : {}),
              ...(typeof mediaPatch.media?.playing === 'boolean' ? { pcPlaying: mediaPatch.media.playing } : {}),
            },
          }))
        }
      } else if (ev === 'radios_state' || ev === 'radios_changed') {
        const radiosPatch = normalizeRadiosPayload(data)
        if (radiosPatch) {
          setState((prev) => {
            const next = { ...prev, pc: { ...prev.pc, ...radiosPatch } }
            saveLivePhase2State(next)
            return next
          })
        }
      } else if (ev === 'latency' && typeof data.latencyMs === 'number') {
        setState((prev) => ({
          ...prev,
          pc: { ...prev.pc, connected: true, latencyMs: data.latencyMs },
        }))
        setPhase4((prev) => ({
          ...prev,
          session: { ...prev.session, latencyMs: data.latencyMs },
        }))
      } else if (ev === 'audio_state') {
        setState((prev) => ({
          ...prev,
          pc: {
            ...prev.pc,
            ...(typeof data.speaker_active === 'boolean' ? { speakerOn: data.speaker_active } : {}),
            ...(typeof data.mic_active === 'boolean' ? { micOn: data.mic_active } : {}),
          },
        }))
      } else if (ev === 'clipboard_changed' && data.text) {
        const txt = String(data.text)
        executeNativePhoneOp('clipboard.set', { text: txt }).catch(() => {})
        setPhase3((prev) => {
          const rest = (prev.clips || []).filter((c) => c.fullValue !== txt && c.text !== txt)
          const next = {
            ...prev,
            clips: [
              {
                id: `clip-pc-${Date.now()}`,
                type: 'text',
                preview: txt.slice(0, 120),
                fullValue: txt,
                text: txt,
                sourceDevice: 'PC',
                direction: 'pc-to-phone',
                timeLabel: 'From PC, just now',
                pinned: false,
                sensitive: false,
                createdAt: Date.now(),
              },
              ...rest.slice(0, 49),
            ],
          }
          saveLivePhase3State(next)
          return next
        })
      } else if (ev === 'files_changed' || ev === 'shared_changed') {
        fetchRemoteFilesQueue(state.pc?.name || 'cavelinux')
          .then((list) => {
            if (list) mergeRemoteTransferFiles(list)
          })
          .catch(() => {})
        fetchSharedFolder()
          .then((snap) => {
            if (snap && Array.isArray(snap.notes)) {
              commitPhase3((prev) => ({ ...prev, sharedNotes: snap.notes }))
            }
          })
          .catch(() => {})
      }
    })
    return () => {
      active = false
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
      appStateHandle?.remove?.()
      if (netTimer) clearTimeout(netTimer)
      unsubNet()
      unsubPerms()
      unsubSync()
      tm.stopAutoProbe()
    }
  }, [])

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
      saveLivePhase2State(next)
      return next
    })
  }, [])

  const commitPhase3 = useCallback((updater) => {
    setPhase3((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      saveLivePhase3State(next)
      return next
    })
  }, [])

  // Hydrate Phase 3 & Phase 4 live data (PC clipboard, files, timeline, notifications, photos, SMS, contacts, calls, apps)
  useEffect(() => {
    let active = true
    const runPhase3Hydration = async () => {
      const [clipsRes, timelineRes, filesRes, sharedRes, alertsRes, photosRes, smsRes, contactsRes, callsRes, appsRes] = await Promise.allSettled([
        fetchLiveClips(),
        fetchLiveTimeline(state.pc?.name || 'cavelinux'),
        fetchRemoteFilesQueue(state.pc?.name || 'cavelinux'),
        fetchSharedFolder(),
        fetchLiveNotifications(),
        fetchLivePhotosMeta(24, { withThumbnails: false }),
        fetchLiveSmsThreads(20),
        fetchLiveContacts(120),
        fetchLiveCallRecents(25),
        fetchLivePcApps(),
      ])
      if (!active) return
      const photosOverlayOpen = overlayStackRef.current.some((o) => o?.type === 'photos')
      commitPhase3((prev) => {
        let nextClips = prev.clips
        if (clipsRes.status === 'fulfilled' && Array.isArray(clipsRes.value) && clipsRes.value.length > 0) {
          for (const c of clipsRes.value) {
            if (!nextClips.some((x) => x.fullValue === c.fullValue)) {
              nextClips = appendClip(nextClips, c)
            }
          }
          persistEncryptedClips(nextClips)
        }
        const nextTimeline =
          timelineRes.status === 'fulfilled' && Array.isArray(timelineRes.value) && timelineRes.value.length > 0
            ? [...timelineRes.value, ...prev.timeline.filter((e) => !String(e.id).startsWith('audit-'))].slice(0, 60)
            : prev.timeline
        const nextAlerts =
          alertsRes.status === 'fulfilled' && Array.isArray(alertsRes.value) && alertsRes.value.length > 0
            ? alertsRes.value
            : prev.notifications
        const photosVal = photosRes.status === 'fulfilled' ? photosRes.value : null
        const prevThumbById = new Map(
          (prev.photos || [])
            .filter((p) => p && p.thumbUrl)
            .flatMap((p) => {
              const entries = []
              if (p.id) entries.push([String(p.id), p.thumbUrl])
              if (p.nativeId) entries.push([String(p.nativeId), p.thumbUrl])
              return entries
            })
        )
        const nextPhotos =
          !photosOverlayOpen && photosVal && Array.isArray(photosVal.items) && photosVal.items.length > 0
            ? photosVal.items.map((item) => {
                const preserved = item.thumbUrl || prevThumbById.get(String(item.id || '')) || prevThumbById.get(String(item.nativeId || '')) || ''
                return preserved ? { ...item, thumbUrl: preserved } : item
              })
            : prev.photos
        const nextPhotosAccess = photosVal
          ? photosVal.requiresPermission
            ? 'denied'
            : photosVal.limited
              ? 'limited'
              : 'allowed'
          : prev.photosAccess
        const nextConversations =
          smsRes.status === 'fulfilled' && Array.isArray(smsRes.value) && smsRes.value.length > 0
            ? smsRes.value
            : prev.conversations
        const nextContacts =
          contactsRes.status === 'fulfilled' && Array.isArray(contactsRes.value) && contactsRes.value.length > 0
            ? contactsRes.value
            : prev.contacts
        const nextCalls =
          callsRes.status === 'fulfilled' && Array.isArray(callsRes.value) && callsRes.value.length > 0
            ? callsRes.value
            : prev.callRecents
        const nextSharedNotes =
          sharedRes.status === 'fulfilled' && Array.isArray(sharedRes.value?.notes)
            ? sharedRes.value.notes
            : prev.sharedNotes
        return {
          ...prev,
          clips: nextClips,
          timeline: nextTimeline,
          notifications: nextAlerts,
          photos: nextPhotos,
          photosAccess: nextPhotosAccess,
          conversations: nextConversations,
          contacts: nextContacts,
          callRecents: nextCalls,
          sharedNotes: nextSharedNotes,
        }
      })
      if (appsRes.status === 'fulfilled' && Array.isArray(appsRes.value) && appsRes.value.length > 0) {
        commitPhase4((prev) => ({
          ...prev,
          appWindows: appsRes.value,
        }))
      }
      if (filesRes.status === 'fulfilled' && Array.isArray(filesRes.value) && filesRes.value.length > 0) {
        mergeRemoteTransferFiles(filesRes.value)
      }
    }
    runPhase3HydrationRef.current = runPhase3Hydration
    if (isLiveBackendAvailable()) runPhase3Hydration()
    return () => {
      active = false
      if (runPhase3HydrationRef.current === runPhase3Hydration) {
        runPhase3HydrationRef.current = null
      }
    }
  }, [state.pc?.name, commitPhase3, commitPhase4, mergeRemoteTransferFiles])

  // Keep Home phone Photos preview synced with real thumbnails without overwriting paginated PhotosScreen state.
  const homePhotosPerm = (onboardingState.permissions || []).find((p) => p.key === 'photos_videos')?.state || 'unasked'
  useEffect(() => {
    let active = true
    if (overlay?.type === 'photos' || tab !== 'home') return undefined
    fetchLivePhotosMeta(6, { withThumbnails: true }).then((meta) => {
      if (!active || !meta || overlayStackRef.current.some((o) => o?.type === 'photos')) return
      const nextAccess = meta.requiresPermission ? 'denied' : meta.limited ? 'limited' : 'allowed'
      commitPhase3((prev) => {
        const prevThumbById = new Map(
          (prev.photos || [])
            .filter((p) => p && p.thumbUrl)
            .flatMap((p) => [
              ...(p.id ? [[String(p.id), p.thumbUrl]] : []),
              ...(p.nativeId ? [[String(p.nativeId), p.thumbUrl]] : []),
            ])
        )
        const nextItems = meta.items.length > 0
          ? meta.items.map((item) => {
              const preserved = item.thumbUrl || prevThumbById.get(String(item.id || '')) || prevThumbById.get(String(item.nativeId || '')) || ''
              return preserved ? { ...item, thumbUrl: preserved } : item
            })
          : prev.photos
        return {
          ...prev,
          photos: meta.items.length > 0 || meta.requiresPermission ? nextItems : prev.photos,
          photosAccess: nextAccess,
        }
      })
    })
    return () => {
      active = false
    }
  }, [overlay?.type, tab, homePhotosPerm, commitPhase3])

  // Refresh live phone notifications whenever opening the Alerts overlay
  useEffect(() => {
    if (overlay?.type !== 'alerts') return undefined
    let active = true
    fetchLiveNotifications()
      .then((items) => {
        if (!active || !Array.isArray(items)) return
        commitPhase3((prev) => ({
          ...prev,
          notifications: items,
        }))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [overlay?.type, commitPhase3])

  // Hydrate Phase 5 settings, PC telemetry, and appearance from backend
  useEffect(() => {
    let active = true
    if (!isLiveBackendAvailable()) return undefined
    hydratePhase5Snapshot()
      .then((snap) => {
        if (!active || !snap) return
        commitPhase5((prev) => ({
          ...prev,
          pcDetail: snap.pcDetail ? { ...prev.pcDetail, ...snap.pcDetail } : prev.pcDetail,
          appearance: snap.preferences
            ? {
                ...prev.appearance,
                reducedMotion: snap.preferences.reduced_motion || prev.appearance.reducedMotion,
                textSize: snap.preferences.font_size || prev.appearance.textSize,
              }
            : prev.appearance,
        }))
        if (typeof snap.pcBattery === 'number') {
          setState((prev) => ({
            ...prev,
            pc: { ...prev.pc, battery: snap.pcBattery },
          }))
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [commitPhase5])

  const recorderRef = useRef({ mr: null, stream: null, chunks: [] })
  const recorderStatus = phase3.recorder?.status
  useEffect(() => {
    if (recorderStatus !== 'recording') return undefined
    const id = setInterval(() => {
      commitPhase3((prev) => ({
        ...prev,
        recorder: { ...prev.recorder, elapsedSec: (prev.recorder.elapsedSec || 0) + 1 },
      }))
    }, 1000)
    return () => clearInterval(id)
  }, [recorderStatus, commitPhase3])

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

  const executeLiveUpload = useCallback(
    (job, rawFile) => {
      if (!rawFile || !isLiveBackendAvailable()) return
      liveTransferAssetsRef.current.set(job.id, { rawFile })
      uploadFileToPc(rawFile, job.fileName)
        .then((saved) => {
          const remoteName = saved?.name || job.fileName
          const nextKind = saved?.kind || job.kind
          const nextThumb =
            nextKind === 'image' || nextKind === 'video' ? getRemoteTransferThumbUrl(remoteName) : job.thumbUrl
          commitTransfers((prev) =>
            prev.map((j) =>
              j.id === job.id
                ? {
                    ...j,
                    remoteName,
                    ext: saved?.ext || j.ext,
                    mime: saved?.mime || j.mime,
                    kind: nextKind,
                    thumbUrl: nextThumb || j.thumbUrl,
                    size: Number(saved?.size_bytes ?? saved?.size ?? j.size) || j.size,
                    transferredBytes: Number(saved?.size_bytes ?? saved?.size ?? j.size) || j.size,
                    status: 'complete',
                    progress: 100,
                    verified: true,
                    rate: '',
                    error: null,
                  }
                : j
            )
          )
          pushTimeline({
            type: 'files',
            icon: nextKind === 'image' ? 'img' : 'file',
            title: remoteName,
            detail: `Sent to ${state.pc.name}`,
            refId: job.id,
          })
          showToast(`Sent ${remoteName} to ${state.pc.name}`)
        })
        .catch((err) => {
          commitTransfers((prev) =>
            prev.map((j) =>
              j.id === job.id ? { ...j, status: 'failed', error: err?.message || 'Upload failed', rate: '' } : j
            )
          )
          showToast(err?.message || `Failed sending ${job.fileName}`)
        })
    },
    [commitTransfers, pushTimeline, state.pc.name, showToast]
  )

  const executeLiveDownload = useCallback(
    (job, entry) => {
      if (!entry || !isLiveBackendAvailable()) return
      liveTransferAssetsRef.current.set(job.id, { pcEntry: entry })
      downloadPcFileToPhone(entry)
        .then((dl) => {
          commitTransfers((prev) =>
            prev.map((j) =>
              j.id === job.id
                ? {
                    ...j,
                    status: 'complete',
                    progress: 100,
                    size: dl.size || j.size,
                    transferredBytes: dl.size || j.size,
                    verified: true,
                    rate: '',
                    error: null,
                  }
                : j
            )
          )
          if (dl.savedPath) {
            showToast(`Saved ${dl.name} to ${dl.savedPath}`)
          } else {
            showToast(`Downloaded ${dl.name}`)
          }
        })
        .catch((err) => {
          commitTransfers((prev) =>
            prev.map((j) =>
              j.id === job.id ? { ...j, status: 'failed', error: err?.message || 'Download failed', rate: '' } : j
            )
          )
          showToast(err?.message || `Failed downloading ${job.fileName}`)
        })
    },
    [commitTransfers, showToast]
  )

  const handleTogglePinFolder = useCallback(
    (folder) => {
      let nowPinned = false
      commitPhase3((prev) => {
        const nextPinned = togglePinnedFolder(prev.pinnedFolders, folder)
        nowPinned = nextPinned.length > (prev.pinnedFolders || []).length
        return { ...prev, pinnedFolders: nextPinned }
      })
      showToast(nowPinned ? `Pinned ${folder?.name || 'folder'}` : `Unpinned ${folder?.name || 'folder'}`)
    },
    [commitPhase3, showToast]
  )

  const handleSendClipboardText = useCallback(
    async (explicitText = '') => {
      let textToSend = String(explicitText || '').trim()
      if (!textToSend) {
        textToSend = await readPhoneClipboardText()
      }
      if (!textToSend) {
        showToast('Clipboard is empty — type or copy text first')
        return
      }
      if (isLiveBackendAvailable()) {
        api.remoteClipboardSet(textToSend).catch(() => {})
      }
      const nextClips = appendClip(phase3.clips, {
        id: `clip-${Date.now()}`,
        type: 'text',
        preview: textToSend.slice(0, 120),
        fullValue: textToSend,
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
    },
    [phase3.clips, state.pc.name, commitPhase3, pushTimeline, showToast]
  )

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
      if (cur.overlay?.type === 'item' && typeof window !== 'undefined' && typeof window.__amethystItemBack === 'function') {
        try {
          if (window.__amethystItemBack()) return
        } catch {}
      }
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
      const cleanPatch = { ...patch }
      delete cleanPatch.replaySpeakerAudio
      if (Object.keys(cleanPatch).length > 0) {
        commitState((prev) => ({
          ...prev,
          pc: { ...prev.pc, ...cleanPatch },
        }))
      }
      if (patch?.replaySpeakerAudio) {
        replaySpeakerAudio()
      }
      if (typeof patch?.speakerOn === 'boolean') {
        setSpeakerOn(patch.speakerOn)
      }
      if (typeof patch?.micOn === 'boolean') {
        setMicOn(patch.micOn)
      }
      if (typeof patch?.playPhoneSoundOnPc === 'boolean') {
        setPlayPhoneSoundOnPc(patch.playPhoneSoundOnPc)
      }
      if (patch) {
        const metricPatch = {}
        if (typeof patch.volume === 'number') metricPatch.volume = patch.volume
        if (typeof patch.muted === 'boolean') metricPatch.pcMuted = patch.muted
        if (typeof patch.micMuted === 'boolean') metricPatch.pcMicMuted = patch.micMuted
        if (typeof patch.media?.playing === 'boolean') metricPatch.pcPlaying = patch.media.playing
        if (Object.keys(metricPatch).length > 0) {
          commitPhase4((prev) => ({
            ...prev,
            metrics: { ...prev.metrics, ...metricPatch },
          }))
        }
      }
      if (
        patch &&
        (patch.media !== undefined ||
          typeof patch.volume === 'number' ||
          typeof patch.muted === 'boolean' ||
          typeof patch.micMuted === 'boolean' ||
          typeof patch.sink === 'string' ||
          typeof patch.source === 'string' ||
          typeof patch.wifi === 'boolean' ||
          typeof patch.bluetooth === 'boolean' ||
          typeof patch.clipboardText === 'string')
      ) {
        syncPcControl(patch)
      }
    },
    [commitState, commitPhase4]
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
        manualDisconnectRef.current = true
        setManualDisconnect(true)
        tmRef.current?.stopAutoProbe?.()
        disconnectFromPc().catch(() => {})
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
        triggerPowerAction('shutdown')
        showToast(`Sent shut down to ${pcName}`)
      } else if (actionId === 'sleep') {
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'asleep' },
        }))
        triggerPowerAction('sleep')
        showToast(`Putting ${pcName} to sleep…`)
      } else if (actionId === 'hibernate') {
        triggerPowerAction('sleep')
        showToast(`Hibernating ${pcName}…`)
      } else if (actionId === 'restart') {
        triggerPowerAction('reboot')
        showToast(`Restarting ${pcName}…`)
      } else if (actionId === 'clear-clipboard') {
        commitPhase3((prev) => ({ ...prev, clips: [] }))
        persistEncryptedClips([])
        showToast('Clipboard history cleared')
      } else if (actionId === 'clear-timeline') {
        commitPhase3((prev) => ({ ...prev, timeline: [] }))
        showToast('Timeline cleared (files kept)')
      } else if (actionId === 'discard-recording') {
        try {
          recorderRef.current.mr?.stop?.()
          recorderRef.current.stream?.getTracks?.().forEach((t) => t.stop())
        } catch {
          // Ignore recorder teardown errors
        }
        recorderRef.current = { mr: null, stream: null, chunks: [] }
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
        manualDisconnectRef.current = true
        tmRef.current?.stopAutoProbe?.()
        handleUpdatePc({ connected: false, sharingScreen: false })
        commitPhase3((prev) => ({
          ...prev,
          connection: { ...prev.connection, status: 'disconnected' },
        }))
        setOverlay(null)
        showToast(`Unpaired ${pcName}`)
        unpairFromBackend().catch(() => {}).finally(() => {
          onUnpair?.()
        })
      } else if (actionId === 'clear-library-cache') {
        commitPhase5((prev) => ({
          ...prev,
          libraryPrefs: { ...prev.libraryPrefs, extraCacheBytes: 0, cacheClearedAt: Date.now() },
        }))
        showToast({ message: 'Cleared thumbnail cache (saved items kept)', tone: 'success' })
      } else if (actionId === 'disconnect-todo') {
        if (isLiveBackendAvailable()) {
          api.disconnectMicrosoft().catch(() => {})
        }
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
              if (isLiveBackendAvailable()) {
                if (keyName === 'GEMINI_API_KEY') api.deletePhoneLlmSettings().catch(() => {})
                else if (keyName === 'COMPOSIO_API_KEY') api.deletePhoneComposioSettings().catch(() => {})
              }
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

  // Offline/synthetic transfer queue progression only when no live backend upload is active
  const workingJobId = useMemo(
    () => (state.pc.connected && !isLiveBackendAvailable() ? transferQueue.find((j) => j.status === 'working')?.id || null : null),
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
        const nextOverlay = { type, ...extra }
        commitOverlayStack([{ type: 'files' }, nextOverlay], nextOverlay)
        return
      }
      if (type === 'dial') {
        const nextOverlay = { type: 'dial', ...extra }
        commitOverlayStack([{ type: 'calls' }, nextOverlay], nextOverlay)
        return
      }
      if (type === 'scanner') {
        const nextOverlay = { type: 'scanner', ...extra }
        commitOverlayStack([{ type: 'camera' }, nextOverlay], nextOverlay)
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
    [setOverlay, pushOverlay, commitOverlayStack]
  )

  const handleToggleTask = useCallback(
    (taskId) => {
      const current = state.tasks.find((t) => t.id === taskId)
      if (!current) return
      const nextDone = !current.done
      const applyLocal = (doneVal) =>
        commitState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, done: doneVal } : t)),
        }))
      applyLocal(nextDone)
      if (isLiveBackendAvailable() && current._remoteId) {
        api
          .updateTask(current._remoteId, { status: nextDone ? 'completed' : 'open' })
          .catch(() => {
            applyLocal(current.done)
            showToast('Could not update task on PC')
          })
      }
      showToast(nextDone ? 'Task completed' : 'Task reopened', 'Undo', () => {
        applyLocal(current.done)
        if (isLiveBackendAvailable() && current._remoteId) {
          api.updateTask(current._remoteId, { status: current.done ? 'completed' : 'open' }).catch(() => {})
        }
      })
    },
    [state.tasks, commitState, showToast]
  )

  const handleSaveTask = useCallback(
    (draft) => {
      const tempId = `task-${Date.now()}`
      const newTask = {
        id: tempId,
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
      if (isLiveBackendAvailable()) {
        api
          .createTask({
            title: draft.title,
            notes: draft.note && draft.note !== draft.list ? draft.note : null,
            due_date_hint: draft.dueLabel || null,
            priority: draft.priority || 'medium',
            list: draft.list && draft.list !== 'Local' ? draft.list : null,
            add_to_my_day: draft.bucket === 'today',
          })
          .then((saved) => {
            if (saved?.id) {
              const normalized = normalizeTaskRow(saved)
              commitState((prev) => ({
                ...prev,
                tasks: prev.tasks.map((t) => (t.id === tempId ? normalized : t)),
              }))
            }
          })
          .catch((err) => {
            showToast(err?.message || 'Saved locally (PC sync failed)')
          })
      }
    },
    [commitState, setOverlay, showToast]
  )

  const handleCreateCollection = useCallback(
    ({ name, color, icon }) => {
      const tempId = `col-${Date.now()}`
      const nextCol = {
        id: tempId,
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
      if (isLiveBackendAvailable()) {
        api
          .createLibraryList({ title: name, icon: icon || 'bookmark' })
          .then((res) => {
            if (res?.id) {
              const normalized = { ...normalizeLibraryList({ ...res, title: name, icon }), color }
              commitState((prev) => ({
                ...prev,
                collections: prev.collections.map((c) => (c.id === tempId ? normalized : c)),
              }))
            }
          })
          .catch(() => {
            showToast(`Created "${name}" locally`)
          })
      }
    },
    [commitState, setOverlay, showToast]
  )

  const handleToggleSaved = useCallback(
    (itemId) => {
      const target = state.libraryItems.find((it) => it.id === itemId)
      const nextSaved = target ? !target.saved : true
      commitState((prev) => ({
        ...prev,
        libraryItems: prev.libraryItems.map((it) =>
          it.id === itemId ? { ...it, saved: !it.saved } : it
        ),
      }))
      if (isLiveBackendAvailable() && target?._remoteId) {
        if (!nextSaved) {
          api.deleteLibraryItem(target._remoteId, { soft: true }).catch(() => {})
        } else {
          api.restoreLibraryItem(target._remoteId).catch(() => {})
        }
      }
    },
    [state.libraryItems, commitState]
  )

  const handleToggleItemCollection = useCallback(
    (itemId, colId) => {
      const targetItem = state.libraryItems.find((it) => it.id === itemId)
      const targetCol = state.collections.find((c) => c.id === colId)
      const alreadyIn = Boolean(targetItem && (targetItem.collections || []).includes(colId))
      commitState((prev) => {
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
      if (isLiveBackendAvailable() && targetItem?._remoteId && targetCol?._remoteId) {
        if (alreadyIn) {
          api.removeLibraryListMember(targetCol._remoteId, { itemId: targetItem._remoteId }).catch(() => {})
        } else {
          api.addLibraryListMember(targetCol._remoteId, { item_ids: [targetItem._remoteId] }).catch(() => {})
        }
      }
    },
    [state.libraryItems, state.collections, commitState]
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
      const target = state.chats.find((c) => c.id === chatId)
      commitState((prev) => ({
        ...prev,
        chats: prev.chats.filter((c) => c.id !== chatId),
      }))
      if (isLiveBackendAvailable() && target?._remoteId) {
        api.deleteConversation(target._remoteId).catch(() => {})
      }
    },
    [state.chats, commitState]
  )

  const handleOpenPairing = useCallback(
    (mode) => {
      if (onOpenPairing) {
        setOverlayStack([])
        overlayStackRef.current = []
        setTab('home')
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
    if (nextState === 'allowed') {
      const nativeMap = {
        notifications: 'notification_access',
        photos_videos: 'media',
        files: 'media',
        camera: 'camera',
        microphone: 'microphone',
        nearby_devices: 'bluetooth',
        sms_contacts: 'sms_contacts',
        phone_calls: 'phone_calls',
      }
      const mapped = nativeMap[key]
      if (mapped) {
        requestFeaturePermissions(mapped, `Allow ${key.replace(/_/g, ' ')} so Amethyst Companion works seamlessly.`).catch(() => {})
      }
    }
  }, [])

  const selectedLibraryItem = useMemo(() => {
    if (overlay?.type !== 'item') return null
    if (overlay.item) return overlay.item
    const needle = String(overlay.itemId || '')
    const match = state.libraryItems.find((it) => String(it.id) === needle || String(it._remoteId) === needle)
    if (match) return match._raw || match
    return needle ? { id: needle } : state.libraryItems[0]?._raw || state.libraryItems[0] || null
  }, [overlay, state.libraryItems])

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
    if (!target.open && isLiveBackendAvailable()) {
      dispatchRemoteCommand('app.focus', target.name)
    }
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
      handleOpenPhase3('camera', { autoStart: true })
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
      const activePlayerId = tile.playerId || state.pc?.media?.playerId || state.pc?.media?.players?.[0]?.playerId || null
      const curPlaying = typeof tile.playing === 'boolean' ? tile.playing : Boolean(phase4.metrics.pcPlaying)
      const next = !curPlaying
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, pcPlaying: next },
      }))
      commitState((prev) => ({
        ...prev,
        pc: {
          ...prev.pc,
          media: {
            ...prev.pc.media,
            playing: next,
            players: Array.isArray(prev.pc?.media?.players)
              ? prev.pc.media.players.map((p) =>
                  !activePlayerId || p.playerId === activePlayerId ? { ...p, playing: next } : p
                )
              : prev.pc?.media?.players,
          },
        },
      }))
      dispatchRemoteCommand('media.playPause', activePlayerId)
      return
    }
    if (tile.cmd === 'media.mute') {
      const next = !phase4.metrics.pcMuted
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, pcMuted: next },
      }))
      commitState((prev) => ({
        ...prev,
        pc: { ...prev.pc, muted: next },
      }))
      syncPcControl({ muted: next })
      return
    }
    if (tile.cmd === 'media.next' || tile.cmd === 'media.prev') {
      const activePlayerId = tile.playerId || state.pc?.media?.playerId || state.pc?.media?.players?.[0]?.playerId || null
      dispatchRemoteCommand(tile.cmd, activePlayerId)
      return
    }
    if (tile.cmd === 'media.mic') {
      const next = !phase4.metrics.pcMicMuted
      handleUpdatePc({ micMuted: next })
      return
    }
    if (tile.cmd === 'media.volUp' || tile.cmd === 'media.volDown') {
      const delta = tile.cmd === 'media.volUp' ? 10 : -10
      const nextVol = Math.max(0, Math.min(100, (phase4.metrics.volume ?? 0) + delta))
      lastLocalVolumeAtRef.current = Date.now()
      commitPhase4((prev) => ({
        ...prev,
        metrics: { ...prev.metrics, volume: nextVol },
      }))
      commitState((prev) => ({
        ...prev,
        pc: { ...prev.pc, volume: nextVol },
      }))
      syncPcControl({ volume: nextVol })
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
      showToast(`Capturing ${state.pc.name} screen…`)
      captureRemoteScreenshot().then((shot) => {
        if (shot?.image) {
          commitPhase4((prev) => ({
            ...prev,
            mirror: {
              ...prev.mirror,
              lastScreenshotAt: Date.now(),
              lastScreenshotImage: shot.image,
            },
          }))
          setScreenshotPreview(shot.image)
          showToast(`Screenshot saved on ${state.pc.name}`)
        } else {
          showToast(`Screenshot failed on ${state.pc.name}`)
        }
      })
      return
    }
    if (tile.cmd === 'capture.clip') {
      pushOverlay({ type: 'clipboard' })
      return
    }
    if (tile.cmd === 'sys.lock' || tile.cmd === 'sys.ring') {
      dispatchRemoteCommand(tile.cmd)
      showToast(tile.cmd === 'sys.lock' ? `${state.pc.name} locked` : `Ringing ${state.pc.name}…`)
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
      requestPcWake().then(() => probePcReconnect()).then((probe) => {
        if (probe?.ok) {
          handleUpdatePc({ connected: true })
          commitPhase4((prev) => ({
            ...prev,
            session: { ...prev.session, state: 'live' },
          }))
        } else {
          commitPhase4((prev) => ({
            ...prev,
            session: { ...prev.session, state: state.pc.connected ? 'live' : 'offline' },
          }))
        }
      })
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
      const target = tile.targetDesktopId || tile.appId || tile.label
      dispatchRemoteCommand('app.focus', target)
      showToast(`Opening ${tile.targetName || tile.label} on ${state.pc.name}…`)
      return
    }
    dispatchRemoteCommand(tile.cmd, tile.label)
    showToast(`${tile.label} sent to ${state.pc.name}`)
  }

  const tabSlideVariants = useMemo(() => getTabSlideVariants(reducedMotion), [reducedMotion])
  const overlayVariants = useMemo(() => getOverlayVariants(reducedMotion), [reducedMotion])
  const backdropRecessVariants = useMemo(() => getBackdropRecessVariants(reducedMotion), [reducedMotion])
  const hasDepthOverlay = Boolean(overlay && overlay.type !== 'search') || Boolean(tab === 'library' && libraryOverlayOpen)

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
        <motion.div
          className="m-tab-stage"
          variants={backdropRecessVariants}
          initial={false}
          animate={hasDepthOverlay ? 'recessed' : 'resting'}
        >
          <AnimatePresence mode="popLayout" custom={tabDir} initial={false}>
            <motion.div
              key={tab}
              custom={tabDir}
              variants={tabSlideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                willChange: 'transform, opacity',
                backfaceVisibility: 'hidden',
              }}
            >
            {tab === 'home' && (
              <HomeTab
                state={effectiveState}
                reducedMotion={reducedMotion}
                permsSummary={permsSummary}
                transferQueue={transferQueue}
                photos={phase3.photos || []}
                photosAccess={
                  permStateFor('photos_videos') === 'allowed' || phase3.photosAccess !== 'allowed'
                    ? phase3.photosAccess
                    : permStateFor('photos_videos')
                }
                pinnedFolders={phase3.pinnedFolders}
                timelineCount={phase3.timeline.length}
                onOpenPhotoPermission={() => {
                  handleUpdatePermission('photos_videos', 'allowed')
                  openNativePermissionSettings('media').catch(() => {})
                  showToast('Set Photos and videos to Always allow all')
                }}
                onUpdatePc={handleUpdatePc}
                onQuickSendPhoto={async (item) => {
                  const fileName = item?.fileName || `photo_${Date.now()}.jpg`
                  if (!state.pc.connected) {
                    commitTransfers((prev) =>
                      enqueueTransfer(
                        prev,
                        [{
                          fileName,
                          mime: item?.mime || 'image/jpeg',
                          kind: 'image',
                          size: Number(item?.bytes || 0),
                          direction: 'phone-to-pc',
                          source: 'Home',
                          target: state.pc.name,
                        }],
                        { pcConnected: false }
                      ).queue
                    )
                    return
                  }
                  await sendNativePhotoToPc(item)
                  commitTransfers((prev) =>
                    enqueueTransfer(
                      prev,
                      [{
                        fileName,
                        mime: item?.mime || 'image/jpeg',
                        kind: 'image',
                        size: Number(item?.bytes || 0),
                        direction: 'phone-to-pc',
                        source: 'Home',
                        target: state.pc.name,
                      }],
                      { pcConnected: true }
                    ).queue.map((j) =>
                      j.fileName === fileName && j.status === 'working'
                        ? { ...j, status: 'done', progress: 100 }
                        : j
                    )
                  )
                  pushTimeline({
                    type: 'files',
                    icon: 'img',
                    title: fileName,
                    detail: `Sent to ${state.pc.name}`,
                  })
                }}
                onToggleGroup={handleToggleGroup}
                onRequestConfirm={(action) => {
                  setToast(null)
                  pushOverlay({ type: 'confirm', action })
                }}
                onNavigateTab={switchTab}
                onOpenLibraryItem={(itemId) => pushOverlay({ type: 'item', itemId: String(itemId) })}
                onOpenNewCollection={() => setOverlay({ type: 'new-collection' })}
                onOpenAddTask={() => setOverlay({ type: 'add-task' })}
                onOpenPairing={handleOpenPairing}
                onReconnect={async () => {
                  showToast('Reconnecting…')
                  const probe = await probePcReconnect().catch(() => ({ ok: false }))
                  if (probe?.ok) {
                    manualDisconnectRef.current = false
                    setManualDisconnect(false)
                    tmRef.current?.startAutoProbe?.(20000)
                    ensureNativePhoneRelayRunning().catch(() => {})
                    reconnectRemoteSocket({ force: true })
                    handleUpdatePc({ connected: true })
                    showToast({ message: `Connected to ${state.pc.name}`, tone: 'success' })
                  } else {
                    handleUpdatePc({ connected: false, sharingScreen: false })
                    showToast({ message: 'PC still unreachable', tone: 'error' })
                  }
                }}
                onOpenPermissions={() => setOverlay({ type: 'permissions' })}
                onOpenPhase3={handleOpenPhase3}
                onSendClipboardToPc={() => handleSendClipboardText('')}
                onRingPc={async () => {
                  showToast(`Ringing ${state.pc.name}…`)
                  await triggerRingPc(state.pc.id)
                }}
                onLockPc={async () => {
                  await triggerPowerAction('lock')
                  showToast(`${state.pc.name} locked`)
                }}
                onToast={showToast}
              />
            )}

            {tab === 'library' && (
              <MobileLibrary
                onSelectItem={(item) => {
                  if (!item) return
                  pushOverlay({ type: 'item', itemId: String(item.id), item })
                }}
                onOpenAsk={(ctx) => pushOverlay({ type: 'ask-library', context: ctx || null })}
                onOpenCapture={() => window.dispatchEvent(new CustomEvent('amethyst:library:create'))}
                onOverlayChange={setLibraryOverlayOpen}
                onUnpair={onUnpair}
                onOpenPairing={onOpenPairing}
              />
            )}

            {tab === 'ask' && (
              <AskTab
                state={state}
                onSelectModel={(modelId) => commitState((prev) => ({ ...prev, selectedModelId: modelId }))}
                onUpsertChat={handleUpsertChat}
                onDeleteChat={handleDeleteChat}
                onOpenLibraryItem={(itemId) => pushOverlay({ type: 'item', itemId: String(itemId) })}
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
        </motion.div>

        {/* Bottom 4-tab floating pill + Quick-Add FAB */}
        <AnimatePresence initial={false}>
          {!overlay && !(tab === 'library' && libraryOverlayOpen) && (
            <motion.div
              key="m2-nav-dock"
              className="m2-nav-dock"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.96 }}
              transition={{ duration: reducedMotion ? 0.1 : 0.22, ease: M_EASE_CUSTOM }}
            >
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
              aria-label={tab === 'library' ? 'Add to Library' : 'Quick add'}
              onClick={() => {
                triggerHaptic('light')
                if (tab === 'library') {
                  window.dispatchEvent(new CustomEvent('amethyst:library:create'))
                } else {
                  setOverlay({ type: 'search' })
                }
              }}
            >
              <Plus size={24} strokeWidth={2.2} aria-hidden="true" />
            </AppButton>
            </motion.div>
          )}
        </AnimatePresence>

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

        {/* Direction-, depth- and role-aware overlays: pushes reverse on back,
            remote modes cross in tab order, forms lift from context */}
        <AnimatePresence mode="sync" custom={overlayMotion.exit} initial={false}>
          {overlay && overlay.type !== 'search' && (
            <motion.div
              key={overlayRenderKey(overlay)}
              custom={overlayMotion.enter}
              className="m-push-sheet"
              variants={overlayVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              style={{ position: 'absolute', inset: 0, zIndex: 80, pointerEvents: 'auto', willChange: 'transform, opacity', backfaceVisibility: 'hidden' }}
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

              {overlay.type === 'item' && selectedLibraryItem && (
                <div style={{ position: 'relative', width: '100%', height: '100%', background: '#F2F2F7', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                  <MobileLibraryItem
                    key={`mobile-lib-item-${selectedLibraryItem.id || overlay.itemId}`}
                    item={selectedLibraryItem}
                    onBack={popOverlay}
                    onOpenLibraryItem={(itemId) => pushOverlay({ type: 'item', itemId: String(itemId) })}
                    onAskAgent={(it) => {
                      const title = it?.title || 'Saved item'
                      const summaryText = it?.summary || it?.description || it?.snippet || `Ready to discuss "${title}".`
                      const askChat = {
                        id: `chat-item-${it?.id || Date.now()}`,
                        title: String(title).slice(0, 32),
                        meta: 'Just now',
                        model: state.selectedModelId || 'Gemini 2.5 Flash',
                        messages: [
                          { id: `m-u-${Date.now()}`, role: 'user', text: `Tell me more about ${title}.` },
                          {
                            id: `m-a-${Date.now() + 1}`,
                            role: 'assistant',
                            text: summaryText,
                            citations: [{ type: 'library', id: String(it?.id || ''), label: title }],
                          },
                        ],
                      }
                      handleUpsertChat(askChat)
                      setOverlay(null)
                      switchTab('ask')
                    }}
                    onDeleteItem={(deletedId) => {
                      const needle = String(deletedId ?? selectedLibraryItem?.id ?? '')
                      commitState((prev) => ({
                        ...prev,
                        libraryItems: prev.libraryItems.filter((it) => String(it.id) !== needle && String(it._remoteId) !== needle),
                        savedCountTotal: Math.max(0, (prev.savedCountTotal || 1) - 1),
                      }))
                      window.dispatchEvent(new CustomEvent('amethyst:library:refresh'))
                      popOverlay()
                    }}
                  />
                </div>
              )}

              {overlay.type === 'ask-library' && (
                <MobileAskLibrary
                  onBack={popOverlay}
                  onSelectItem={(it) => {
                    if (!it) return
                    pushOverlay({ type: 'item', itemId: String(it.id), item: it })
                  }}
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
                    manualDisconnectRef.current = false
                    setManualDisconnect(false)
                    tmRef.current?.startAutoProbe?.(20000)
                    tmRef.current?.probe?.().catch(() => {})
                    ensureNativePhoneRelayRunning().catch(() => {})
                    reconnectRemoteSocket({ force: true })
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
                  onSendClip={handleSendClipboardText}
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
                  pinnedFolders={phase3.pinnedFolders}
                  sharedNotesCount={(phase3.sharedNotes || []).length}
                  getRawFile={(id) => liveTransferAssetsRef.current.get(id)?.rawFile || null}
                  onSaveJobCopy={async (job, raw) => {
                    try {
                      const res = await downloadPcFileToPhone(
                        raw ? { ...job, rawFile: raw } : job
                      )
                      showToast(res?.savedPath ? `Saved ${res.name} to ${res.savedPath}` : `Saved ${res.name}`)
                    } catch (err) {
                      showToast(err?.message || `Failed saving ${job.fileName}`)
                    }
                  }}
                  onBack={popOverlay}
                  onOpenTab={(nextType) => pushOverlay({ type: nextType })}
                  onOpenSharedFolder={() => pushOverlay({ type: 'shared' })}
                  onOpenPinnedFolder={(pin) =>
                    pin.overlayType === 'shared'
                      ? pushOverlay({ type: 'shared' })
                      : pushOverlay({ type: 'files-pc', initialPath: pin.path })
                  }
                  onTogglePinFolder={handleTogglePinFolder}
                  onPause={(id) => commitTransfers((prev) => pauseTransfer(prev, id))}
                  onResume={(id) => {
                    const target = transferQueue.find((j) => j.id === id)
                    commitTransfers((prev) => resumeTransfer(prev, id, { pcConnected: state.pc.connected }))
                    if (state.pc.connected && isLiveBackendAvailable() && target) {
                      const asset = liveTransferAssetsRef.current.get(id)
                      if (asset?.rawFile) executeLiveUpload(target, asset.rawFile)
                      else if (asset?.pcEntry || target.path) executeLiveDownload(target, asset?.pcEntry || { name: target.fileName, path: target.path })
                    }
                  }}
                  onRetry={(id) => {
                    const target = transferQueue.find((j) => j.id === id)
                    commitTransfers((prev) => retryTransfer(prev, id, { pcConnected: state.pc.connected }))
                    if (state.pc.connected && isLiveBackendAvailable() && target) {
                      const asset = liveTransferAssetsRef.current.get(id)
                      if (asset?.rawFile) executeLiveUpload(target, asset.rawFile)
                      else if (asset?.pcEntry || target.path) executeLiveDownload(target, asset?.pcEntry || { name: target.fileName, path: target.path })
                    }
                  }}
                  onCancel={(id) => {
                    liveTransferAssetsRef.current.delete(id)
                    commitTransfers((prev) => cancelTransfer(prev, id))
                  }}
                  onEnqueue={(items, opts) => {
                    const res = enqueueTransfer(transferQueue, items, {
                      pcConnected: state.pc.connected,
                      ...opts,
                    })
                    const createdJobs = res.added
                    commitTransfers(res.queue)
                    createdJobs.forEach((job, idx) => {
                      const raw = items[idx]?.rawFile
                      if (raw) {
                        liveTransferAssetsRef.current.set(job.id, { rawFile: raw })
                        if (state.pc.connected && isLiveBackendAvailable()) {
                          executeLiveUpload(job, raw)
                        }
                      }
                    })
                    showToast(
                      state.pc.connected
                        ? `Sending ${items[0]?.fileName || 'file'}…`
                        : 'Saved to queue — Send when reconnected'
                    )
                  }}
                  onOpenDisconnected={() => pushOverlay({ type: 'disconnected' })}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'shared' && (
                <SharedFolderScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  pinned={(phase3.pinnedFolders || []).some(
                    (p) => p.id === 'shared' || p.overlayType === 'shared' || p.path === '/Amethyst Synced'
                  )}
                  sharedFiles={[]}
                  sharedNotes={phase3.sharedNotes || []}
                  onSyncSnapshot={(snap) => {
                    if (Array.isArray(snap?.notes)) {
                      commitPhase3((prev) => ({ ...prev, sharedNotes: snap.notes }))
                    }
                    if (Array.isArray(snap?.files)) {
                      const pcNameNow = state.pc?.name || 'cavelinux'
                      mergeRemoteTransferFiles(
                        snap.files
                          .filter((f) => !f.is_dir)
                          .map((f) => ({
                            id: `remote-file-${f.name}`,
                            direction: 'pc-to-phone',
                            source: pcNameNow,
                            target: 'Amethyst Transfers',
                            fileName: f.fileName || f.name,
                            remoteName: f.remoteName || f.fileName || f.name,
                            ext: f.ext || '',
                            mime: f.mime || 'application/octet-stream',
                            kind: f.kind || 'file',
                            thumbUrl:
                              f.thumbUrl ||
                              ((f.kind === 'image' || f.kind === 'video')
                                ? getRemoteTransferThumbUrl(f.remoteName || f.fileName || f.name)
                                : ''),
                            size: Number(f.size_bytes ?? f.size ?? 0),
                            transferredBytes: Number(f.size_bytes ?? f.size ?? 0),
                            progress: 100,
                            status: 'complete',
                            verified: true,
                          }))
                      )
                    }
                  }}
                  onTogglePin={() =>
                    handleTogglePinFolder({
                      id: 'shared',
                      name: 'Shared folder',
                      path: '/Downloads/Amethyst Transfers',
                      overlayType: 'shared',
                    })
                  }
                  onUploadPickedFiles={async (picked) => {
                    const jobs = picked.map((f) => ({
                      fileName: f.name,
                      mime: f.type || 'application/octet-stream',
                      kind: (f.type || '').startsWith('image/')
                        ? 'image'
                        : (f.type || '').startsWith('video/')
                          ? 'video'
                          : 'file',
                      localUrl:
                        ((f.type || '').startsWith('image/') || (f.type || '').startsWith('video/')) &&
                        typeof URL !== 'undefined' &&
                        URL.createObjectURL
                          ? URL.createObjectURL(f)
                          : '',
                      size: f.size || 0,
                      rawFile: f,
                      direction: 'phone-to-pc',
                      source: 'This phone',
                      target: state.pc.name,
                    }))
                    const res = enqueueTransfer(transferQueue, jobs, {
                      pcConnected: state.pc.connected,
                      duplicatePolicy: 'keep-both',
                    })
                    commitTransfers(res.queue)
                    res.added.forEach((job, idx) => {
                      const raw = jobs[idx]?.rawFile
                      if (raw && state.pc.connected && isLiveBackendAvailable()) {
                        executeLiveUpload(job, raw)
                      }
                    })
                    showToast(
                      state.pc.connected ? `Adding ${jobs[0]?.fileName || 'file'} to Shared folder…` : 'Queued for Shared folder'
                    )
                  }}
                  onOpenPcFolder={(targetPath) =>
                    pushOverlay({ type: 'files-pc', initialPath: targetPath || '/Downloads/Amethyst Transfers' })
                  }
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'files-pc' && (
                <FilesPCScreen
                  key={overlay.initialPath || '/'}
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  filesPermission={permStateFor('files')}
                  initialPath={overlay.initialPath || '/'}
                  pinnedFolders={phase3.pinnedFolders}
                  sortBy={phase3.pcBrowserSort}
                  onChangeSort={(sort) => commitPhase3((prev) => ({ ...prev, pcBrowserSort: sort }))}
                  onTogglePinFolder={handleTogglePinFolder}
                  onOpenSharedFolder={() => replaceOverlay({ type: 'shared' })}
                  onBack={popOverlay}
                  onOpenTab={(nextType) => {
                    if (nextType === 'files') popOverlay()
                    else replaceOverlay({ type: nextType })
                  }}
                  onDownloadEntries={(entries) => {
                    const jobs = entries.map((e) => ({
                      fileName: e.name,
                      path: e.path,
                      ext: e.ext || '',
                      mime: e.mime || 'application/octet-stream',
                      thumbUrl: e.thumbUrl || '',
                      size: e.bytes || 1200 * 1024,
                      kind: e.kind || 'file',
                      direction: 'pc-to-phone',
                      source: state.pc.name,
                      target: 'This phone',
                    }))
                    let createdJobs = []
                    commitTransfers((prev) => {
                      const res = enqueueTransfer(prev, jobs, { pcConnected: state.pc.connected })
                      createdJobs = res.added
                      return res.queue
                    })
                    if (state.pc.connected && isLiveBackendAvailable()) {
                      createdJobs.forEach((job, idx) => {
                        const entry = entries[idx]
                        if (entry?.path) executeLiveDownload(job, entry)
                      })
                    }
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
                    permStateFor('photos_videos') === 'allowed' || phase3.photosAccess !== 'allowed'
                      ? phase3.photosAccess
                      : permStateFor('photos_videos')
                  }
                  stripPhotoLocation={phase3.stripPhotoLocation}
                  onBack={popOverlay}
                  onChangeStripLocation={(val) =>
                    commitPhase3((prev) => ({ ...prev, stripPhotoLocation: val }))
                  }
                  onRequestPhotoPermission={() => {
                    handleUpdatePermission('photos_videos', 'allowed')
                    showToast('Allow all photos and videos in the prompt')
                  }}
                  onOpenPhotoSettings={() => {
                    openNativePermissionSettings('media').catch(() => {})
                    showToast('Open Permissions -> Photos and videos -> Always allow all')
                  }}
                  onRefreshPhotos={async () => {
                    const meta = await fetchLivePhotosMeta(48, { withThumbnails: false })
                    if (!meta) return
                    commitPhase3((prev) => ({
                      ...prev,
                      photos: meta.items,
                      photosAccess: meta.requiresPermission ? 'denied' : meta.limited ? 'limited' : 'allowed',
                    }))
                  }}
                  onSendSelectedPhotos={async (items, { stripLocation }) => {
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
                    if (state.pc.connected) {
                      Promise.allSettled(items.map((p) => sendNativePhotoToPc(p))).then((results) => {
                        const sentNames = new Set(
                          items
                            .filter((_, idx) => results[idx]?.status === 'fulfilled')
                            .map((p) => p.fileName)
                        )
                        if (sentNames.size > 0) {
                          commitTransfers((prev) =>
                            prev.map((j) =>
                              sentNames.has(j.fileName) && j.status === 'working'
                                ? { ...j, status: 'done', progress: 100 }
                                : j
                            )
                          )
                        }
                      })
                    }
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
                  mutedApps={phase3.mutedNotificationApps || []}
                  onBack={popOverlay}
                  onToggleMirroringPaused={(val) => {
                    commitPhase3((prev) => ({ ...prev, mirroringPaused: val }))
                    if (isLiveBackendAvailable()) {
                      api.post('/phone/notifications/prefs', { desktop_notifications: !val }).catch(() => {})
                    }
                  }}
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
                  onToggleMuteApp={(appName) => {
                    const prevMuted = phase3.mutedNotificationApps || []
                    const exists = prevMuted.some((a) => String(a).toLowerCase() === String(appName).toLowerCase())
                    const nextMuted = exists
                      ? prevMuted.filter((a) => String(a).toLowerCase() !== String(appName).toLowerCase())
                      : [...prevMuted, appName]
                    commitPhase3((prev) => ({
                      ...prev,
                      mutedNotificationApps: nextMuted,
                    }))
                    if (isLiveBackendAvailable()) {
                      api.post('/phone/notifications/prefs', { blocked_apps: nextMuted }).catch(() => {})
                    }
                  }}
                  onRequestNotificationAccess={() => {
                    openNativePermissionSettings('notifications')
                    handleUpdatePermission('notifications', 'allowed')
                    showToast('Opening Notification Access settings')
                  }}
                  onRefreshNotifications={async () => {
                    const items = await fetchLiveNotifications()
                    if (Array.isArray(items)) {
                      commitPhase3((prev) => ({ ...prev, notifications: items }))
                      showToast('Notifications refreshed')
                    }
                  }}
                  onReplyNotification={async (item, text) => {
                    if (!item?.key) {
                      showToast(`Sent reply: ${text}`)
                      return true
                    }
                    try {
                      const res = await executeNativePhoneOp('notification.reply', { key: item.key, text })
                      if (res?.ok === false) throw new Error('Reply unsupported for this alert')
                      showToast(`Replied on ${item.app}`)
                      return true
                    } catch (err) {
                      showToast(err?.message || 'Reply failed')
                      return false
                    }
                  }}
                  onActionNotification={async (item, action) => {
                    if (!item?.key) return false
                    try {
                      const index = typeof action?.index === 'number' ? action.index : 0
                      const res = await executeNativePhoneOp('notification.action', { key: item.key, index })
                      if (res?.ok === false) throw new Error('Action could not run')
                      showToast(`${action?.title || 'Action'} sent`)
                      return true
                    } catch (err) {
                      showToast(err?.message || 'Action failed')
                      return false
                    }
                  }}
                  onClearNotification={(id) => {
                    const removed = phase3.notifications.find((n) => n.id === id)
                    if (!removed) return
                    if (removed.key) {
                      executeNativePhoneOp('notification.dismiss', { key: removed.key }).catch(() => {})
                    }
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
                    const targetConv = phase3.conversations.find((c) => c.id === conversationId)
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === conversationId ? { ...c, unreadCount: 0 } : c
                      ),
                    }))
                    if (targetConv?.threadId) {
                      fetchLiveSmsMessages(targetConv.threadId).then((msgs) => {
                        if (!Array.isArray(msgs)) return
                        commitPhase3((prev) => ({
                          ...prev,
                          conversations: prev.conversations.map((c) =>
                            c.id === conversationId ? { ...c, messages: msgs } : c
                          ),
                        }))
                      }).catch(() => {})
                    }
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
                  onSendMessage={async (convId, text, attachments) => {
                    const msgId = `cm-${Date.now()}`
                    const online = state.pc.connected
                    const convObj = phase3.conversations.find((c) => c.id === convId)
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
                    let nextMsgState = online ? 'sent' : 'queued'
                    if (online && convObj?.notificationKey) {
                      try {
                        const res = await executeNativePhoneOp('notification.reply', {
                          key: convObj.notificationKey,
                          text,
                        })
                        if (res?.ok) nextMsgState = 'delivered'
                      } catch {
                        nextMsgState = 'queued'
                      }
                    } else if (convObj?.threadId && convObj?.number) {
                      try {
                        const res = await sendLiveSms(convObj.number, text)
                        if (res?.ok) nextMsgState = 'delivered'
                      } catch {
                        nextMsgState = 'queued'
                      }
                    } else if (!online) {
                      showToast('Message queued until online')
                    }
                    commitPhase3((prev) => ({
                      ...prev,
                      conversations: prev.conversations.map((c) =>
                        c.id === convId
                          ? {
                              ...c,
                              messages: c.messages.map((m) => (m.id === msgId ? { ...m, state: nextMsgState } : m)),
                            }
                          : c
                      ),
                    }))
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
                  onPlaceCall={async (formattedNumber, route) => {
                    try {
                      if (route !== 'pc') {
                        const dialed = await dialLiveNumber(formattedNumber).catch(() => null)
                        if (!dialed?.ok && typeof window !== 'undefined') {
                          window.location.href = `tel:${encodeURIComponent(formattedNumber)}`
                        }
                      }
                    } catch {
                      // Ignore tel: scheme errors in headless desktop browser
                    }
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
                  onStartRecording={async () => {
                    recorderRef.current = { mr: null, stream: null, chunks: [] }
                    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
                      try {
                        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
                        const chunks = []
                        const mr = new MediaRecorder(stream)
                        mr.ondataavailable = (e) => {
                          if (e.data && e.data.size > 0) chunks.push(e.data)
                        }
                        mr.start(500)
                        recorderRef.current = { mr, stream, chunks }
                      } catch {
                        showToast('Microphone unavailable; timing locally')
                      }
                    }
                    commitPhase3((prev) => ({
                      ...prev,
                      recorder: { ...prev.recorder, status: 'recording', elapsedSec: 0, markers: [] },
                    }))
                  }}
                  onPauseResume={() => {
                    const isPausing = phase3.recorder.status === 'recording'
                    try {
                      if (isPausing) recorderRef.current.mr?.pause?.()
                      else recorderRef.current.mr?.resume?.()
                    } catch {
                      // Ignore pause/resume errors
                    }
                    commitPhase3((prev) => ({
                      ...prev,
                      recorder: {
                        ...prev.recorder,
                        status: isPausing ? 'paused' : 'recording',
                      },
                    }))
                  }}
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
                  onStopAndSend={async () => {
                    const sec = Math.max(1, phase3.recorder.elapsedSec)
                    const fileName = `Voice-note-${new Date().toISOString().slice(11, 16).replace(':', '')}.webm`
                    let recordedBlob = null
                    const { mr, stream, chunks } = recorderRef.current
                    if (mr && mr.state !== 'inactive') {
                      recordedBlob = await new Promise((resolve) => {
                        mr.onstop = () => resolve(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }))
                        mr.stop()
                      })
                    } else if (chunks?.length > 0) {
                      recordedBlob = new Blob(chunks, { type: 'audio/webm' })
                    }
                    stream?.getTracks?.().forEach((t) => t.stop())
                    recorderRef.current = { mr: null, stream: null, chunks: [] }
                    const recEntry = {
                      id: `rec-${Date.now()}`,
                      title: `Voice note (${formatTimer(sec)})`,
                      durationSec: sec,
                      durationLabel: formatTimer(sec),
                      state: state.pc.connected ? 'on-pc' : 'queued',
                      createdAt: Date.now(),
                      markers: phase3.recorder.markers,
                    }
                    let addedJob = null
                    commitTransfers((prev) => {
                      const res = enqueueTransfer(
                        prev,
                        [
                          {
                            fileName,
                            mime: recordedBlob?.type || 'audio/webm',
                            kind: 'audio',
                            size: recordedBlob?.size || sec * 32000,
                            direction: 'phone-to-pc',
                            source: 'Voice recorder',
                            target: state.pc.name,
                          },
                        ],
                        { pcConnected: state.pc.connected }
                      )
                      addedJob = res.added[0] || null
                      return res.queue
                    })
                    if (recordedBlob && addedJob && state.pc.connected && isLiveBackendAvailable()) {
                      uploadFileToPc(recordedBlob, fileName)
                        .then(() => {
                          commitTransfers((prev) =>
                            prev.map((j) =>
                              j.id === addedJob.id
                                ? { ...j, status: 'complete', progress: 100, transferredBytes: recordedBlob.size, verified: true, rate: '' }
                                : j
                            )
                          )
                        })
                        .catch((err) => {
                          commitTransfers((prev) =>
                            prev.map((j) =>
                              j.id === addedJob.id ? { ...j, status: 'failed', error: err?.message || 'Upload failed', rate: '' } : j
                            )
                          )
                        })
                    }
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
                  autoStart={Boolean(overlay.autoStart)}
                  camera={phase4.camera}
                  permissions={phase4Perms}
                  onGrantPermission={(k) => {
                    handleUpdatePermission(k, 'allowed')
                    showToast(`${k === 'camera' ? 'Camera' : 'Microphone'} access allowed`)
                  }}
                  onUpdateCamera={(patch) =>
                    commitPhase4((prev) => ({ ...prev, camera: { ...prev.camera, ...patch } }))
                  }
                  onStreamFrame={(dataUrl, meta) => sendPhoneCameraFrame(dataUrl, meta)}
                  onStopStream={() => stopPhoneCameraStream()}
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
                    const addedJob = res.added[0]
                    if (state.pc.connected && isLiveBackendAvailable()) {
                      const scanSummary = pages.map((p) => `${p.label} (${p.edges})`).join('\n')
                      const scanBlob = typeof Blob !== 'undefined' ? new Blob([scanSummary], { type: 'text/plain' }) : null
                      saveMobileCaptureToLibrary({
                        title: fileName,
                        text: scanSummary,
                        blob: scanBlob,
                      }).then((saved) => {
                        if (addedJob && saved?.id) {
                          commitTransfers((prev) =>
                            prev.map((j) =>
                              j.id === addedJob.id
                                ? { ...j, status: 'complete', progress: 100, transferredBytes: j.size, verified: true, rate: '' }
                                : j
                            )
                          )
                        }
                      })
                    }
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
                  onSelectMode={selectRemoteMode}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onSendCommand={(cmd, label) => {
                    dispatchRemoteCommand(cmd, label)
                  }}
                  onSendDelta={(dx, dy) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', dx, dy })
                  }}
                  onSendAbsolute={(x, y) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', absolute: true, x, y })
                  }}
                  onOpenFullScreen={() => pushOverlay({ type: 'pc-screen' })}
                  onReconnect={async () => {
                    const probe = await probePcReconnect()
                    if (probe.ok) {
                      manualDisconnectRef.current = false
                      setManualDisconnect(false)
                      tmRef.current?.startAutoProbe?.(20000)
                      ensureNativePhoneRelayRunning().catch(() => {})
                      reconnectRemoteSocket({ force: true })
                      handleUpdatePc({ connected: true })
                      showToast(`Connected to ${state.pc.name}`)
                    } else {
                      showToast(`${state.pc.name} unreachable`)
                    }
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
                  onSelectMode={selectRemoteMode}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onSendCommand={(cmd, label) => {
                    dispatchRemoteCommand(cmd, label)
                  }}
                  onSendDelta={(dx, dy) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', dx, dy })
                  }}
                  onSendAbsolute={(x, y) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', absolute: true, x, y })
                  }}
                  onOpenFullScreen={() => pushOverlay({ type: 'pc-screen' })}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'present' && (
                <PresentScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  session={phase4.session}
                  remote={phase4.remote}
                  onSelectMode={selectRemoteMode}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onSendDelta={(dx, dy) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', dx, dy })
                  }}
                  onSendAbsolute={(x, y) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', absolute: true, x, y })
                  }}
                  onEndPresentation={() => pushOverlay({ type: 'confirm', action: 'end-present' })}
                  onOpenFullScreen={() => pushOverlay({ type: 'pc-screen' })}
                  onBack={popOverlay}
                  onToast={showToast}
                />
              )}

              {overlay.type === 'remote-screen' && (
                <RemotePcScreen
                  pcName={state.pc.name}
                  pcConnected={state.pc.connected}
                  remote={phase4.remote}
                  onUpdateRemote={(patch) =>
                    commitPhase4((prev) => ({ ...prev, remote: { ...prev.remote, ...patch } }))
                  }
                  onSelectMode={selectRemoteMode}
                  onSendCommand={(cmd, label) => {
                    dispatchRemoteCommand(cmd, label)
                  }}
                  onSendDelta={(dx, dy) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', dx, dy })
                  }}
                  onSendAbsolute={(x, y) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', absolute: true, x, y })
                  }}
                  onOpenFullScreen={() => pushOverlay({ type: 'pc-screen' })}
                  onReconnect={async () => {
                    const probe = await probePcReconnect()
                    if (probe.ok) {
                      manualDisconnectRef.current = false
                      setManualDisconnect(false)
                      tmRef.current?.startAutoProbe?.(20000)
                      ensureNativePhoneRelayRunning().catch(() => {})
                      reconnectRemoteSocket({ force: true })
                      handleUpdatePc({ connected: true })
                      showToast(`Connected to ${state.pc.name}`)
                    } else {
                      showToast(`${state.pc.name} unreachable`)
                    }
                  }}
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
                  onSendCommand={(cmd, label) => {
                    dispatchRemoteCommand(cmd, label)
                    showToast(`${label} on ${state.pc.name}`)
                  }}
                  onSendDelta={(dx, dy) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', dx, dy })
                  }}
                  onSendAbsolute={(x, y) => {
                    sendRemoteWsOrRest({ type: 'mouse_move', absolute: true, x, y })
                  }}
                  onRequestPowerAction={(actionKey) => {
                    const map = { 'sleep-pc': 'sleep', 'shutdown-pc': 'shutdown' }
                    pushOverlay({ type: 'confirm', action: map[actionKey] || 'sleep' })
                  }}
                  onReconnect={async () => {
                    const probe = await probePcReconnect()
                    if (probe.ok) {
                      manualDisconnectRef.current = false
                      setManualDisconnect(false)
                      tmRef.current?.startAutoProbe?.(20000)
                      ensureNativePhoneRelayRunning().catch(() => {})
                      reconnectRemoteSocket({ force: true })
                      handleUpdatePc({ connected: true })
                    } else showToast(`${state.pc.name} unreachable`)
                  }}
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
                  hasMediaPlayer={Boolean(state.pc?.media?.players?.length)}
                  media={state.pc?.media}
                  onPauseAllMedia={() => {
                    dispatchRemoteCommand('media.pauseAll')
                    commitPhase4((prev) => ({
                      ...prev,
                      metrics: { ...prev.metrics, pcPlaying: false },
                    }))
                    commitState((prev) => ({
                      ...prev,
                      pc: {
                        ...prev.pc,
                        media: {
                          ...prev.pc.media,
                          playing: false,
                          players: Array.isArray(prev.pc?.media?.players)
                            ? prev.pc.media.players.map((p) => ({ ...p, playing: false }))
                            : prev.pc?.media?.players,
                        },
                      },
                    }))
                  }}
                  session={phase4.session}
                  metrics={phase4.metrics}
                  mirror={phase4.mirror}
                  deckGroups={currentDeckGroups}
                  appWindows={phase4.appWindows}
                  micMuted={Boolean(phase4.metrics.pcMicMuted ?? state.pc.micMuted)}
                  speakerOn={Boolean(state.pc.speakerOn)}
                  defaultSource={state.pc.defaultSource}
                  sources={state.pc.sources}
                  sourceOutputs={state.pc.sourceOutputs}
                  onToggleSpeaker={(v) => handleUpdatePc({ speakerOn: v })}
                  onSelectSource={(source) => {
                    if (!source) return
                    const nextSource = (state.pc.sources || []).find((s) => s.name === source) || null
                    handleUpdatePc({
                      source,
                      ...(nextSource ? { defaultSource: nextSource } : {}),
                    })
                  }}
                  onSeek={(position, playerId) => {
                    const nextPos = Math.max(0, Math.round(position))
                    handleUpdatePc({
                      media: {
                        ...state.pc.media,
                        position: nextPos,
                        positionTs: Date.now() / 1000,
                        seekPosition: nextPos,
                        playerId: playerId || state.pc?.media?.playerId || null,
                      },
                    })
                  }}
                  onSelectGroup={(nextGroup) => {
                    const targetType = nextGroup === 'main' ? 'deck' : `deck-${nextGroup}`
                    replaceOverlay({ type: targetType })
                  }}
                  onOpenEditDeck={(group) => pushOverlay({ type: 'edit-deck', group })}
                  onToggleGauges={() => {
                    commitPhase4((prev) => {
                      const cur = getDeckForPc(prev.deckByPc, pcDeckKey)
                      const nextShow = cur.main?.showGauges === false
                      return {
                        ...prev,
                        deckByPc: {
                          ...(prev.deckByPc || {}),
                          [pcDeckKey]: {
                            ...cur,
                            main: { ...cur.main, showGauges: nextShow },
                          },
                        },
                      }
                    })
                  }}
                  onTileCommand={handleDeckTileCommand}
                  onVolumeChange={(vol) => {
                    lastLocalVolumeAtRef.current = Date.now()
                    commitPhase4((prev) => ({
                      ...prev,
                      metrics: { ...prev.metrics, volume: vol },
                    }))
                    commitState((prev) => ({
                      ...prev,
                      pc: { ...prev.pc, volume: vol },
                    }))
                    syncPcControl({ volume: vol })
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
                  appDefaults={phase4.metrics?.appDefaults}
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
                  onGamepadChange={(gState) => sendGamepadState(gState)}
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
                  onTogglePcPhoneMaster={(enabled) => {
                    let nextToggles = null
                    commitPhase5((prev) => {
                      nextToggles = {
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
                      }
                      return { ...prev, pcPhoneToggles: nextToggles }
                    })
                    if (nextToggles && isLiveBackendAvailable()) {
                      api.savePreferences({ pc_phone_toggles: nextToggles }).catch(() => {})
                    }
                  }}
                  onTogglePcPhoneCapability={(capKey, enabled, permissionOverride) => {
                    let nextToggles = null
                    commitPhase5((prev) => {
                      nextToggles = {
                        ...prev.pcPhoneToggles,
                        capabilities: {
                          ...prev.pcPhoneToggles.capabilities,
                          [capKey]: {
                            ...prev.pcPhoneToggles.capabilities[capKey],
                            enabled,
                            ...(permissionOverride ? { permission: permissionOverride } : {}),
                          },
                        },
                      }
                      return { ...prev, pcPhoneToggles: nextToggles }
                    })
                    if (nextToggles && isLiveBackendAvailable()) {
                      api.savePreferences({ pc_phone_toggles: nextToggles }).catch(() => {})
                    }
                    if (enabled) {
                      getNativeCapabilities().then((caps) => {
                        if (!caps?.native) return
                        if ((capKey === 'dnd' || capKey === 'ringer') && !caps.dnd) {
                          openNativePermissionSettings('dnd').catch(() => {})
                        } else if (capKey === 'brightness' && !caps.writeSettings) {
                          openNativePermissionSettings('write').catch(() => {})
                        } else if (capKey === 'torch' && !caps.permissions?.camera) {
                          requestFeaturePermissions('camera', 'Allow camera access for PC torch control.').catch(() => {})
                        }
                      }).catch(() => {})
                    }
                  }}
                  onRevokeAllPcPhoneToggles={() => {
                    let nextToggles = null
                    commitPhase5((prev) => {
                      nextToggles = {
                        ...prev.pcPhoneToggles,
                        enabled: false,
                        capabilities: Object.fromEntries(
                          Object.entries(prev.pcPhoneToggles.capabilities).map(([k, v]) => [
                            k,
                            { ...v, enabled: false },
                          ])
                        ),
                      }
                      return { ...prev, pcPhoneToggles: nextToggles }
                    })
                    if (nextToggles && isLiveBackendAvailable()) {
                      api.savePreferences({ pc_phone_toggles: nextToggles }).catch(() => {})
                    }
                  }}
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
                  onSyncNow={async () => {
                    const syncRes = await triggerLiveLibrarySync()
                    commitState((prev) => ({
                      ...prev,
                      syncedLabel: 'Synced just now',
                      ...(Array.isArray(syncRes?.libraryItems) ? { libraryItems: syncRes.libraryItems } : {}),
                      ...(Array.isArray(syncRes?.collections) ? { collections: syncRes.collections } : {}),
                      ...(typeof syncRes?.total === 'number' ? { savedCountTotal: syncRes.total } : {}),
                    }))
                    return syncRes?.total
                  }}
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
                  onSyncNow={async () => {
                    const syncRes = await triggerLiveTasksSync()
                    if (Array.isArray(syncRes?.tasks)) {
                      commitState((prev) => ({ ...prev, tasks: syncRes.tasks }))
                    }
                    if (typeof syncRes?.todoConnected === 'boolean') {
                      setOnboardingState((prev) => {
                        const next = { ...prev, todoConnected: syncRes.todoConnected }
                        saveOnboardingState(next)
                        return next
                      })
                    }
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
                    commitPhase5((prev) => {
                      const nextApp = { ...prev.appearance, ...patch }
                      syncAppearanceToBackend(nextApp)
                      return {
                        ...prev,
                        appearance: nextApp,
                      }
                    })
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

        {screenshotPreview && (
          <div
            className="m4-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="PC Screenshot"
            onClick={() => setScreenshotPreview(null)}
            style={{ zIndex: 200 }}
          >
            <div
              className="m4-sheet-card"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: '94vw', padding: 14 }}
            >
              <div className="m4-sheet-head" style={{ marginBottom: 10 }}>
                <h2 className="m4-sheet-title">{state.pc.name} Screenshot</h2>
                <button
                  type="button"
                  className="m4-row-pill"
                  onClick={() => setScreenshotPreview(null)}
                >
                  Close
                </button>
              </div>
              <img
                src={screenshotPreview}
                alt={`${state.pc.name} screenshot`}
                style={{ width: '100%', maxHeight: '62vh', objectFit: 'contain', borderRadius: 12, background: '#11141c' }}
              />
              <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="m4-row-pill"
                  onClick={() => {
                    captureRemoteScreenshot().then((shot) => {
                      if (shot?.image) setScreenshotPreview(shot.image)
                      else showToast(`Screenshot failed on ${state.pc.name}`)
                    })
                  }}
                >
                  Retake
                </button>
              </div>
            </div>
          </div>
        )}

        {reconnectPrompt && (
          <div
            className="m4-sheet-backdrop"
            style={{ zIndex: 12000 }}
            onClick={() => {
              const req = reconnectPrompt
              setReconnectPrompt(null)
              respondReconnectRequest(req.requestId, false, req.origin).catch(() => {})
            }}
          >
            <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
              <div className="m4-sheet-head">
                <h2 className="m4-sheet-title">Reconnect to {reconnectPrompt.pcName}?</h2>
              </div>
              <p className="m4-placeholder-sub" style={{ margin: '0 0 16px', textAlign: 'left' }}>
                {reconnectPrompt.pcName} wants to reconnect and resume live sync with this phone.
              </p>
              <div className="m4-click-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--ghost"
                  onClick={() => {
                    const req = reconnectPrompt
                    setReconnectPrompt(null)
                    respondReconnectRequest(req.requestId, false, req.origin).catch(() => {})
                  }}
                >
                  Decline
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  onClick={async () => {
                    const req = reconnectPrompt
                    setReconnectPrompt(null)
                    if (req.origin) safeStorage.setItem('amethyst.pc_host', req.origin)
                    await respondReconnectRequest(req.requestId, true, req.origin).catch(() => {})
                    manualDisconnectRef.current = false
                    setManualDisconnect(false)
                    tmRef.current?.startAutoProbe?.(20000)
                    tmRef.current?.probe?.().catch(() => {})
                    ensureNativePhoneRelayRunning({ activeHost: req.origin }).catch(() => {})
                    reconnectRemoteSocket({ force: true })
                    handleUpdatePc({ connected: true })
                    commitPhase3((prev) => ({
                      ...prev,
                      connection: { ...prev.connection, status: 'connected', attempt: 0, lastError: '' },
                    }))
                    showToast(`Connected to ${req.pcName}`)
                  }}
                >
                  Approve
                </AppButton>
              </div>
            </div>
          </div>
        )}

        <Phase5ToastHost
          toast={toast}
          onDismiss={() => setToast(null)}
          reducedMotion={reducedMotion}
        />
      </div>
    </MotionConfig>
  )
}
