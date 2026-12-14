import { safeStorage } from '../../lib/storage.js'

export const PHASE5_STORAGE_KEY = 'amethyst.phase5.state.v1'

export const DOCTOR_CACHE_TTL_MS = 30 * 1000
export const DOCTOR_CHECK_TIMEOUT_MS = 3000
export const DOCTOR_TOTAL_BUDGET_MS = 8000

export const DEFAULT_DOCTOR_CHECKS = [
  {
    id: 'localNetwork',
    label: 'Local network',
    detail: 'Same network, direct',
    status: 'pass',
    action: null,
    measuredAt: null,
  },
  {
    id: 'encryption',
    label: 'Encryption',
    detail: 'TLS 1.3',
    status: 'pass',
    action: { label: 'Details', kind: 'tls-details' },
    measuredAt: null,
  },
  {
    id: 'battery',
    label: 'Battery restrictions',
    detail: 'Unrestricted',
    status: 'pass',
    action: null,
    measuredAt: null,
  },
  {
    id: 'usb',
    label: 'USB cable',
    detail: 'Not plugged in',
    status: 'neutral',
    action: { label: 'Help', route: 'help-usb' },
    measuredAt: null,
  },
  {
    id: 'bluetooth',
    label: 'Bluetooth fallback',
    detail: 'Ready',
    status: 'pass',
    action: null,
    measuredAt: null,
  },
  {
    id: 'relay',
    label: 'Mobile data relay',
    detail: 'Off',
    status: 'neutral',
    action: { label: 'Switch', kind: 'relay-switch' },
    measuredAt: null,
  },
]

export const DEFAULT_PC_PHONE_TOGGLES = {
  enabled: true,
  capabilities: {
    dnd: { key: 'dnd', label: 'Do Not Disturb', enabled: true, permission: 'granted', note: 'Only while connected' },
    ringer: { key: 'ringer', label: 'Ringer', enabled: true, permission: 'granted', note: 'Ring or vibrate mode' },
    torch: { key: 'torch', label: 'Torch', enabled: true, permission: 'granted', note: 'Requires active camera or foreground service' },
    brightness: { key: 'brightness', label: 'Brightness', enabled: true, permission: 'app-scoped', note: 'App-scoped unless system write access is granted' },
  },
  recentChanges: [
    { id: 'pt-1', capability: 'Do Not Disturb', value: 'On during presentation', timeLabel: '14 min ago' },
    { id: 'pt-2', capability: 'Brightness', value: 'Dimmed to 35% (app-scoped)', timeLabel: '2 hr ago' },
  ],
}

export const NOTIFICATION_CHANNELS = [
  {
    id: 'connection',
    name: 'Connection',
    importance: 'Low',
    sound: false,
    lockScreen: 'No clipboard content',
    subtitle: 'Ongoing while connected',
    behaviourNote: 'Cannot be fully disabled during active capture.',
    defaultEnabled: true,
  },
  {
    id: 'transfers',
    name: 'Transfers',
    importance: 'Default',
    sound: true,
    lockScreen: 'File name only',
    subtitle: 'Sent, received, failed',
    behaviourNote: 'Three or more transfers group into one summary.',
    defaultEnabled: true,
  },
  {
    id: 'calls',
    name: 'Calls',
    importance: 'High',
    sound: true,
    lockScreen: 'Caller hidden by default',
    subtitle: 'Answer or decline on PC',
    behaviourNote: 'High-importance call notification.',
    defaultEnabled: true,
  },
  {
    id: 'security',
    name: 'Security',
    importance: 'High',
    sound: true,
    lockScreen: 'Hidden',
    subtitle: 'Requests from the PC',
    behaviourNote: 'Biometric confirmation required before approval.',
    defaultEnabled: true,
  },
]

export const SHORTCUT_DEFINITIONS = [
  {
    id: 'send-clipboard',
    title: 'Send clipboard',
    subtitle: 'Quick Settings tile',
    kind: 'tile',
    icon: 'clip',
    requiresPc: true,
    requiresUsb: false,
    requiresListener: false,
    hasSwitch: false,
  },
  {
    id: 'usb-only',
    title: 'USB only',
    subtitle: 'Quick Settings tile',
    kind: 'tile',
    icon: 'usb',
    requiresPc: true,
    requiresUsb: true,
    requiresListener: false,
    hasSwitch: false,
  },
  {
    id: 'pc-actions',
    title: 'PC actions',
    subtitle: 'Home widget',
    kind: 'widget',
    icon: 'grid',
    requiresPc: true,
    requiresUsb: false,
    requiresListener: false,
    hasSwitch: false,
  },
  {
    id: 'now-playing',
    title: 'Now playing',
    subtitle: 'Home widget',
    kind: 'widget',
    icon: 'music',
    requiresPc: true,
    requiresUsb: false,
    requiresListener: true,
    hasSwitch: false,
  },
  {
    id: 'from-pc',
    title: 'From PC',
    subtitle: 'Home widget',
    kind: 'widget',
    icon: 'file',
    requiresPc: true,
    requiresUsb: false,
    requiresListener: false,
    hasSwitch: false,
  },
  {
    id: 'share-sheet',
    title: 'Share sheet',
    subtitle: 'Send to PC from any app',
    kind: 'component',
    icon: 'send',
    requiresPc: false,
    requiresUsb: false,
    requiresListener: false,
    hasSwitch: true,
  },
  {
    id: 'selected-text',
    title: 'Selected text menu',
    subtitle: 'Send to PC',
    kind: 'component',
    icon: 'msg',
    requiresPc: false,
    requiresUsb: false,
    requiresListener: false,
    hasSwitch: true,
  },
]

export const DEFAULT_ACCOUNTS_PROVIDERS = [
  { id: 'gemini', name: 'Gemini', mark: 'gemini', models: ['Gemini 2.5 Flash', 'Gemini 2.5 Pro'], secretKey: 'GEMINI_API_KEY' },
  { id: 'composio', name: 'Composio', mark: 'composio', models: [], secretKey: 'COMPOSIO_API_KEY' },
  { id: 'openai', name: 'OpenAI', mark: 'openai', models: ['GPT-4o', 'GPT-4o mini'], secretKey: 'PROVIDER_OPENAI_KEY' },
  { id: 'claude', name: 'Claude', mark: 'claude', models: ['Claude Sonnet', 'Claude Haiku'], secretKey: 'PROVIDER_ANTHROPIC_KEY' },
  { id: 'openrouter', name: 'OpenRouter', mark: 'openrouter', models: ['OpenRouter Auto'], secretKey: 'PROVIDER_OPENROUTER_KEY' },
  { id: 'groq', name: 'Groq', mark: 'groq', models: ['Llama 3.3 70B'], secretKey: 'PROVIDER_GROQ_KEY' },
]

export function createDefaultPhase5State() {
  return {
    pcPhoneToggles: JSON.parse(JSON.stringify(DEFAULT_PC_PHONE_TOGGLES)),
    doctor: {
      lastRunAt: null,
      paused: false,
      relayEnabled: false,
      relayAvailable: true,
      relayRegion: 'ap-south (Mumbai)',
      carrierName: 'Wi-Fi / Carrier fallback',
      estimatedDataRate: '1.8 MB/min idle',
      batteryMode: 'unrestricted', // 'unrestricted' | 'optimized' | 'restricted' | 'unknown'
      usbState: 'unplugged', // 'authorized' | 'unauthorized' | 'unplugged'
      usbSupported: true,
      bluetoothPresent: true,
      bluetoothOn: true,
      bluetoothPaired: true,
      tlsProtocol: 'TLS 1.3',
      tlsCipher: 'TLS_AES_256_GCM_SHA384',
      tlsIssuer: 'Amethyst Local Device CA (SHA-256 pinned)',
      tlsValid: true,
      checks: DEFAULT_DOCTOR_CHECKS.map((c) => ({ ...c })),
    },
    notifications: {
      osPermission: 'granted', // 'granted' | 'denied' | 'unasked'
      channels: {
        connection: { enabled: true, blockedInSystem: false },
        transfers: { enabled: true, blockedInSystem: false },
        calls: { enabled: true, blockedInSystem: false },
        security: { enabled: true, blockedInSystem: false },
      },
      lockScreenHideSensitive: true,
      bypassDndSecurity: false,
      activeUnlockRequest: {
        id: 'unlock-req-1',
        expiresAt: null,
        pending: true,
      },
    },
    libraryPrefs: {
      autoSync: true,
      syncOnCellular: false,
      defaultView: 'list', // 'list' | 'grid'
      lastSyncAt: Date.now() - 11 * 3600 * 1000,
      cacheClearedAt: null,
      extraCacheBytes: 4800000,
    },
    tasksPrefs: {
      defaultList: 'Personal',
      twoWaySync: true,
      accountEmail: 'wayne@outlook.com',
      tokenExpired: false,
    },
    pcDetail: {
      platform: 'Linux 6.12 · Wayland + PipeWire',
      wakeOnLan: true,
      capabilities: {
        mirror: true,
        webcam: true,
        remoteInput: true,
        gamepad: true,
        appWindows: true,
        wakeOnLan: true,
        fingerprintUnlock: true,
      },
    },
    appearance: {
      theme: 'light', // 'system' | 'light'
      textSize: 'standard', // 'standard' | 'large'
      reducedMotion: 'system', // 'system' | 'on' | 'off'
      language: 'en',
    },
    shortcuts: {
      launcherSupportsPin: true,
      osVersion: 14,
      processTextSupported: true,
      notificationListenerGranted: true,
      usbOnlyActive: false,
      previousTransportPolicy: 'auto',
      pcActionsSelected: ['Lock', 'Ring', 'Screenshot', 'Wake'],
      items: {
        'send-clipboard': { status: 'not_added', addedAt: null },
        'usb-only': { status: 'not_added', addedAt: null },
        'pc-actions': { status: 'not_added', addedAt: null },
        'now-playing': { status: 'not_added', addedAt: null },
        'from-pc': { status: 'not_added', addedAt: null },
        'share-sheet': { enabled: true },
        'selected-text': { enabled: true },
      },
    },
  }
}

export function loadPhase5State() {
  const seed = createDefaultPhase5State()
  try {
    const raw = safeStorage.getItem(PHASE5_STORAGE_KEY)
    if (!raw) return seed
    const parsed = JSON.parse(raw)
    return {
      ...seed,
      pcPhoneToggles: {
        ...seed.pcPhoneToggles,
        ...(parsed?.pcPhoneToggles || {}),
        capabilities: {
          ...seed.pcPhoneToggles.capabilities,
          ...(parsed?.pcPhoneToggles?.capabilities || {}),
        },
        recentChanges: Array.isArray(parsed?.pcPhoneToggles?.recentChanges)
          ? parsed.pcPhoneToggles.recentChanges
          : seed.pcPhoneToggles.recentChanges,
      },
      doctor: {
        ...seed.doctor,
        ...(parsed?.doctor || {}),
        checks: Array.isArray(parsed?.doctor?.checks) && parsed.doctor.checks.length > 0
          ? parsed.doctor.checks
          : seed.doctor.checks,
      },
      notifications: {
        ...seed.notifications,
        ...(parsed?.notifications || {}),
        channels: {
          ...seed.notifications.channels,
          ...(parsed?.notifications?.channels || {}),
        },
      },
      libraryPrefs: {
        ...seed.libraryPrefs,
        ...(parsed?.libraryPrefs || {}),
      },
      tasksPrefs: {
        ...seed.tasksPrefs,
        ...(parsed?.tasksPrefs || {}),
      },
      pcDetail: {
        ...seed.pcDetail,
        ...(parsed?.pcDetail || {}),
        capabilities: {
          ...seed.pcDetail.capabilities,
          ...(parsed?.pcDetail?.capabilities || {}),
        },
      },
      appearance: {
        ...seed.appearance,
        ...(parsed?.appearance || {}),
      },
      shortcuts: {
        ...seed.shortcuts,
        ...(parsed?.shortcuts || {}),
        items: {
          ...seed.shortcuts.items,
          ...(parsed?.shortcuts?.items || {}),
        },
      },
    }
  } catch {
    return seed
  }
}

export function savePhase5State(next) {
  try {
    safeStorage.setItem(PHASE5_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota restrictions
  }
}

export function maskSecretKey(rawKey) {
  const clean = String(rawKey || '').trim()
  if (!clean) return ''
  const tail = clean.slice(-4).toUpperCase()
  return `•••• ${tail}`
}

export function formatRelativeTimestamp(ts, now = Date.now()) {
  if (!ts) return 'Last checked just now'
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000))
  if (diffSec < 45) return 'Last checked just now'
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `Last checked ${mins} min ago`
  const hrs = Math.floor(mins / 60)
  return `Last checked ${hrs} hr ago`
}

export function formatByteSize(bytes) {
  const b = Math.max(0, Number(bytes) || 0)
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`
  return `${(b / (1024 * 1024)).toFixed(1)} MB`
}

export function computeLocalStorageBytes(libraryPrefs) {
  let bytes = Number(libraryPrefs?.extraCacheBytes || 0)
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i)
        if (k && k.startsWith('amethyst.')) {
          const val = window.localStorage.getItem(k) || ''
          bytes += (k.length + val.length) * 2
        }
      }
    }
  } catch {
    // Fallback to stored cache baseline
  }
  return bytes
}

export function evaluateDoctorChecks({
  pcConnected = true,
  networkOnline = true,
  transport = 'direct',
  doctorState = {},
  now = Date.now(),
}) {
  const relayOn = Boolean(doctorState.relayEnabled)
  const checks = []

  // 1. Local network
  if (!pcConnected && !networkOnline) {
    checks.push({
      id: 'localNetwork',
      label: 'Local network',
      detail: 'Unreachable',
      status: 'fail',
      action: { label: 'Reconnect', route: 'disconnected' },
      measuredAt: now,
    })
  } else if (!pcConnected) {
    checks.push({
      id: 'localNetwork',
      label: 'Local network',
      detail: 'No PC paired or offline',
      status: 'neutral',
      action: { label: 'Reconnect', route: 'disconnected' },
      measuredAt: now,
    })
  } else if (transport === 'relayed' || (relayOn && transport !== 'direct')) {
    checks.push({
      id: 'localNetwork',
      label: 'Local network',
      detail: 'Relay, not local',
      status: 'warn',
      action: null,
      measuredAt: now,
    })
  } else {
    checks.push({
      id: 'localNetwork',
      label: 'Local network',
      detail: 'Same network, direct',
      status: 'pass',
      action: null,
      measuredAt: now,
    })
  }

  // 2. Encryption
  if (!networkOnline) {
    checks.push({
      id: 'encryption',
      label: 'Encryption',
      detail: 'Cannot verify offline',
      status: 'unknown',
      action: { label: 'Details', kind: 'tls-details' },
      measuredAt: now,
    })
  } else if (!doctorState.tlsValid) {
    checks.push({
      id: 'encryption',
      label: 'Encryption',
      detail: 'Certificate verification failed',
      status: 'fail',
      action: { label: 'Details', kind: 'tls-details' },
      measuredAt: now,
    })
  } else if (transport === 'relayed') {
    checks.push({
      id: 'encryption',
      label: 'Encryption',
      detail: 'TLS 1.2 (relay edge)',
      status: 'warn',
      action: { label: 'Details', kind: 'tls-details' },
      measuredAt: now,
    })
  } else {
    const proto = doctorState.tlsProtocol || 'TLS 1.3'
    checks.push({
      id: 'encryption',
      label: 'Encryption',
      detail: proto,
      status: proto === 'TLS 1.3' ? 'pass' : 'warn',
      action: { label: 'Details', kind: 'tls-details' },
      measuredAt: now,
    })
  }

  // 3. Battery restrictions
  const bat = doctorState.batteryMode || 'unrestricted'
  if (bat === 'unrestricted') {
    checks.push({
      id: 'battery',
      label: 'Battery restrictions',
      detail: 'Unrestricted',
      status: 'pass',
      action: null,
      measuredAt: now,
    })
  } else if (bat === 'optimized') {
    checks.push({
      id: 'battery',
      label: 'Battery restrictions',
      detail: 'Optimized',
      status: 'warn',
      action: { label: 'Fix', kind: 'open-battery-settings' },
      measuredAt: now,
    })
  } else if (bat === 'restricted') {
    checks.push({
      id: 'battery',
      label: 'Battery restrictions',
      detail: 'Restricted',
      status: 'fail',
      action: { label: 'Fix', kind: 'open-battery-settings' },
      measuredAt: now,
    })
  } else {
    checks.push({
      id: 'battery',
      label: 'Battery restrictions',
      detail: 'Unknown',
      status: 'unknown',
      action: { label: 'Open settings', kind: 'open-battery-settings' },
      measuredAt: now,
    })
  }

  // 4. USB cable
  const usbState = doctorState.usbState || 'unplugged'
  if (usbState === 'authorized') {
    checks.push({
      id: 'usb',
      label: 'USB cable',
      detail: 'Connected, authorised',
      status: 'pass',
      action: { label: 'Help', route: 'help-usb' },
      measuredAt: now,
    })
  } else if (usbState === 'unauthorized') {
    checks.push({
      id: 'usb',
      label: 'USB cable',
      detail: 'Connected, not authorised',
      status: 'warn',
      action: { label: 'Authorise', kind: 'authorise-usb' },
      measuredAt: now,
    })
  } else {
    checks.push({
      id: 'usb',
      label: 'USB cable',
      detail: 'Not plugged in',
      status: 'neutral',
      action: { label: 'Help', route: 'help-usb' },
      measuredAt: now,
    })
  }

  // 5. Bluetooth fallback (only shown if adapter present)
  if (doctorState.bluetoothPresent !== false) {
    if (!doctorState.bluetoothOn) {
      checks.push({
        id: 'bluetooth',
        label: 'Bluetooth fallback',
        detail: 'Paired, off',
        status: 'warn',
        action: { label: 'Why?', kind: 'bt-why' },
        measuredAt: now,
      })
    } else if (!doctorState.bluetoothPaired) {
      checks.push({
        id: 'bluetooth',
        label: 'Bluetooth fallback',
        detail: 'Not paired',
        status: 'neutral',
        action: { label: 'Pair', kind: 'bt-pair' },
        measuredAt: now,
      })
    } else {
      checks.push({
        id: 'bluetooth',
        label: 'Bluetooth fallback',
        detail: 'Ready',
        status: 'pass',
        action: null,
        measuredAt: now,
      })
    }
  }

  // 6. Mobile data relay
  if (!doctorState.relayAvailable) {
    checks.push({
      id: 'relay',
      label: 'Mobile data relay',
      detail: 'Unavailable',
      status: 'fail',
      action: { label: 'Switch', kind: 'relay-switch' },
      measuredAt: now,
    })
  } else if (!relayOn) {
    checks.push({
      id: 'relay',
      label: 'Mobile data relay',
      detail: 'Off',
      status: 'neutral',
      action: { label: 'Switch', kind: 'relay-switch' },
      measuredAt: now,
    })
  } else if (!networkOnline) {
    checks.push({
      id: 'relay',
      label: 'Mobile data relay',
      detail: 'Unavailable',
      status: 'fail',
      action: { label: 'Switch', kind: 'relay-switch' },
      measuredAt: now,
    })
  } else {
    checks.push({
      id: 'relay',
      label: 'Mobile data relay',
      detail: transport === 'relayed' ? 'On, slow' : 'On, reachable',
      status: transport === 'relayed' ? 'warn' : 'pass',
      action: { label: 'Switch', kind: 'relay-switch' },
      measuredAt: now,
    })
  }

  return checks
}

export function summarizeDoctorChecks(checks, { networkOnline = true, pcConnected = true } = {}) {
  const list = Array.isArray(checks) ? checks : []
  const attentionCount = list.filter((c) => c.status === 'warn' || c.status === 'fail' || c.status === 'unknown').length
  if (!networkOnline && !pcConnected) return 'Connection unavailable'
  if (attentionCount === 0) return 'All checks passed'
  return attentionCount === 1 ? '1 item needs attention' : `${attentionCount} items need attention`
}

export function runDoctorCheckWithTimeout(fn, timeoutMs = DOCTOR_CHECK_TIMEOUT_MS, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ timedOut: false, aborted: true, result: null })
      return
    }
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ timedOut: true, aborted: false, result: null })
    }, timeoutMs)

    const onAbort = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ timedOut: false, aborted: true, result: null })
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })

    Promise.resolve()
      .then(() => fn())
      .then((res) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener?.('abort', onAbort)
        resolve({ timedOut: false, aborted: false, result: res })
      })
      .catch(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener?.('abort', onAbort)
        resolve({ timedOut: true, aborted: false, result: null })
      })
  })
}

export function getShortcutAvailability(def, { pcConnected, pcName = 'cavelinux', shortcutsState, doctorState }) {
  const items = shortcutsState?.items || {}
  const entry = items[def.id] || {}
  if (def.hasSwitch) {
    if (def.id === 'selected-text' && shortcutsState?.processTextSupported === false) {
      return { disabled: true, reason: 'Process text menu unavailable on this OS', state: 'unsupported' }
    }
    return { disabled: false, enabled: Boolean(entry.enabled), reason: def.subtitle, state: entry.enabled ? 'on' : 'off' }
  }
  if (def.requiresPc && !pcConnected) {
    return {
      disabled: false,
      actionLabel: 'Pair a PC',
      subtitle: `${def.subtitle} · Pair a PC first`,
      status: 'prerequisite_missing',
    }
  }
  if (def.requiresUsb && doctorState?.usbSupported === false) {
    return {
      disabled: true,
      actionLabel: 'Unavailable',
      subtitle: 'USB transport is not available on this PC',
      status: 'unsupported',
    }
  }
  if (def.requiresListener && !shortcutsState?.notificationListenerGranted) {
    return {
      disabled: false,
      actionLabel: 'Grant access',
      subtitle: 'Requires notification listener access',
      status: 'permission_denied',
    }
  }
  if (entry.status === 'added_now') {
    return {
      disabled: false,
      actionLabel: 'Added',
      subtitle: `${def.subtitle} · Active on ${pcName}`,
      status: 'added_now',
    }
  }
  if (entry.status === 'installed') {
    return {
      disabled: false,
      actionLabel: 'Manage',
      subtitle: def.id === 'usb-only' && shortcutsState?.usbOnlyActive
        ? 'Active · Wi-Fi and relay paused'
        : def.subtitle,
      status: 'installed',
    }
  }
  return {
    disabled: false,
    actionLabel: 'Add',
    subtitle: def.subtitle,
    status: 'not_added',
  }
}

export function applyAppearanceToDocument(appearance) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const scale = appearance?.textSize === 'large' ? '1.15' : '1'
  root.style.setProperty('--m-text-scale', scale)
  root.dataset.mobileTextSize = appearance?.textSize === 'large' ? 'large' : 'standard'
  const rm = appearance?.reducedMotion || 'system'
  root.dataset.mobileReducedMotion = rm
}

export function resolveSurfaceState({
  permissionDenied = false,
  error = null,
  offline = false,
  loading = false,
  empty = false,
  noResults = false,
} = {}) {
  if (permissionDenied) return 'permission_denied'
  if (error) return 'error'
  if (offline) return 'offline'
  if (loading) return 'loading'
  if (empty) return 'empty'
  if (noResults) return 'no_results'
  return 'content'
}

export const PHASE5_LIVE_STORAGE_KEY = 'amethyst.mobile.phase5.live.v2'

export function createEmptyPhase5State() {
  const base = createDefaultPhase5State()
  return {
    ...base,
    pcPhoneToggles: {
      ...base.pcPhoneToggles,
      recentChanges: [],
    },
    doctor: {
      ...base.doctor,
      lastRunAt: null,
      paused: false,
      usbSupported: false,
      usbState: 'unplugged',
      bluetoothPresent: false,
      bluetoothOn: false,
      checks: [],
    },
    notifications: {
      ...base.notifications,
      activeUnlockRequest: null,
    },
    libraryPrefs: {
      ...base.libraryPrefs,
      lastSyncAt: null,
      extraCacheBytes: 0,
    },
    tasksPrefs: {
      ...base.tasksPrefs,
      accountEmail: '',
    },
    pcDetail: {
      platform: 'Not paired',
      wakeOnLan: false,
      capabilities: {
        mirror: false,
        webcam: false,
        remoteInput: false,
        gamepad: false,
        appWindows: false,
        wakeOnLan: false,
        fingerprintUnlock: false,
      },
    },
  }
}

export function loadLivePhase5State() {
  const empty = createEmptyPhase5State()
  try {
    const raw = safeStorage.getItem(PHASE5_LIVE_STORAGE_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw)
    return {
      ...empty,
      ...parsed,
      pcPhoneToggles: {
        ...empty.pcPhoneToggles,
        ...(parsed?.pcPhoneToggles || {}),
        capabilities: {
          ...empty.pcPhoneToggles.capabilities,
          ...(parsed?.pcPhoneToggles?.capabilities || {}),
        },
        recentChanges: Array.isArray(parsed?.pcPhoneToggles?.recentChanges) ? parsed.pcPhoneToggles.recentChanges : [],
      },
      doctor: {
        ...empty.doctor,
        ...(parsed?.doctor || {}),
        checks: Array.isArray(parsed?.doctor?.checks) ? parsed.doctor.checks : [],
      },
      notifications: {
        ...empty.notifications,
        ...(parsed?.notifications || {}),
      },
      libraryPrefs: {
        ...empty.libraryPrefs,
        ...(parsed?.libraryPrefs || {}),
      },
      tasksPrefs: {
        ...empty.tasksPrefs,
        ...(parsed?.tasksPrefs || {}),
      },
      pcDetail: {
        ...empty.pcDetail,
        ...(parsed?.pcDetail || {}),
      },
      appearance: {
        ...empty.appearance,
        ...(parsed?.appearance || {}),
      },
      shortcuts: {
        ...empty.shortcuts,
        ...(parsed?.shortcuts || {}),
      },
    }
  } catch {
    return empty
  }
}

export function saveLivePhase5State(state) {
  try {
    safeStorage.setItem(PHASE5_LIVE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage quota errors
  }
}
