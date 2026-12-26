import { safeStorage } from '../../lib/storage.js'

export const PHASE4_STORAGE_KEY = 'amethyst.phase4.state.v1'

export const PHASE4_MAX_APP_WINDOWS = 3

export const DEFAULT_BANKING_APPS = [
  { id: 'bank-one', name: 'Bank of Amethyst', pkg: 'com.amethyst.bank' },
  { id: 'chase-demo', name: 'Chase Mobile', pkg: 'com.chase.sig.android' },
  { id: 'revolut-demo', name: 'Revolut', pkg: 'com.revolut.revolut' },
  { id: 'pay-wallet', name: 'Pay Wallet', pkg: 'com.wallet.payments' },
  { id: 'broker-pro', name: 'Brokerage Pro', pkg: 'com.broker.mobile' },
]

export const DEFAULT_DECK_GROUPS = {
  main: {
    showGauges: true,
    showVolume: true,
    sections: [
      {
        id: 'media',
        title: 'Media',
        tiles: [
          { id: 'prev', label: 'Previous', icon: 'prev', visible: true, cmd: 'media.prev' },
          { id: 'play', label: 'Play', activeLabel: 'Pause', icon: 'play', visible: true, cmd: 'media.playPause' },
          { id: 'next', label: 'Next', icon: 'next', visible: true, cmd: 'media.next' },
          { id: 'mute', label: 'Mute', activeLabel: 'Muted', icon: 'mute', visible: true, cmd: 'media.mute' },
          { id: 'mic', label: 'Mic', activeLabel: 'Mic off', icon: 'mic', visible: true, cmd: 'media.mic' },
        ],
      },
      {
        id: 'apps',
        title: 'Apps',
        tiles: [
          { id: 'editor', label: 'Editor', icon: 'editor', visible: true, cmd: 'app.focus', appId: 'editor' },
          { id: 'browser', label: 'Browser', icon: 'browser', visible: true, cmd: 'app.focus', appId: 'browser' },
          { id: 'terminal', label: 'Terminal', icon: 'terminal', visible: true, cmd: 'app.focus', appId: 'terminal' },
          { id: 'files', label: 'Files', icon: 'files', visible: true, cmd: 'app.focus', appId: 'files' },
        ],
      },
      {
        id: 'capture',
        title: 'Capture',
        tiles: [
          { id: 'record', label: 'Record', activeLabel: 'Stop', icon: 'record', visible: true, cmd: 'capture.record' },
          { id: 'screenshot', label: 'Screenshot', icon: 'screenshot', visible: true, cmd: 'capture.screenshot' },
          { id: 'webcam', label: 'Webcam', icon: 'webcam', visible: true, cmd: 'nav.camera' },
          { id: 'clip', label: 'Clip', icon: 'clip', visible: true, cmd: 'capture.clip' },
        ],
      },
      {
        id: 'system',
        title: 'System',
        tiles: [
          { id: 'lock', label: 'Lock', icon: 'lock', visible: true, cmd: 'sys.lock' },
          { id: 'sleep', label: 'Sleep', icon: 'sleep', visible: true, cmd: 'sys.sleep', confirm: true },
          { id: 'ring', label: 'Ring PC', icon: 'ring', visible: true, cmd: 'sys.ring' },
          { id: 'wake', label: 'Wake', icon: 'wake', visible: true, cmd: 'sys.wake' },
        ],
      },
    ],
  },
  apps: {
    sections: [
      {
        id: 'work',
        title: 'Work',
        tiles: [
          { id: 'editor', label: 'Editor', icon: 'editor', visible: true, cmd: 'app.focus', appId: 'editor' },
          { id: 'terminal', label: 'Terminal', icon: 'terminal', visible: true, cmd: 'app.focus', appId: 'terminal' },
          { id: 'browser', label: 'Browser', icon: 'browser', visible: true, cmd: 'app.focus', appId: 'browser' },
          { id: 'files', label: 'Files', icon: 'files', visible: true, cmd: 'app.focus', appId: 'files' },
        ],
      },
      {
        id: 'chat',
        title: 'Chat and mail',
        tiles: [
          { id: 'mail', label: 'Mail', icon: 'mail', visible: true, cmd: 'app.focus', appId: 'mail' },
          { id: 'chat', label: 'Chat', icon: 'chat', visible: true, cmd: 'app.focus', appId: 'chat' },
          { id: 'meet', label: 'Meet', icon: 'webcam', visible: true, cmd: 'app.focus', appId: 'meet' },
          { id: 'notes', label: 'Notes', icon: 'notes', visible: true, cmd: 'app.focus', appId: 'notes' },
        ],
      },
      {
        id: 'media',
        title: 'Media',
        tiles: [
          { id: 'music', label: 'Music', icon: 'music', visible: true, cmd: 'app.focus', appId: 'music' },
          { id: 'photos', label: 'Photos', icon: 'gallery', visible: true, cmd: 'app.focus', appId: 'photos' },
          { id: 'video', label: 'Video', icon: 'video', visible: true, cmd: 'app.focus', appId: 'video' },
          { id: 'recorder', label: 'Recorder', icon: 'mic', visible: true, cmd: 'app.focus', appId: 'recorder' },
        ],
      },
    ],
  },
  stream: {
    sections: [
      {
        id: 'scenes',
        title: 'Scenes',
        tiles: [
          { id: 'scene-camera', label: 'Camera', icon: 'webcam', visible: true, cmd: 'stream.scene', scene: 'Camera' },
          { id: 'scene-screen', label: 'Screen', icon: 'monitor', visible: true, cmd: 'stream.scene', scene: 'Screen' },
          { id: 'scene-both', label: 'Both', icon: 'layers', visible: true, cmd: 'stream.scene', scene: 'Both' },
          { id: 'scene-start', label: 'Starting', icon: 'timer', visible: true, cmd: 'stream.scene', scene: 'Starting' },
        ],
      },
      {
        id: 'controls',
        title: 'Controls',
        tiles: [
          { id: 'go-live', label: 'Go live', activeLabel: 'Stop live', icon: 'radio', visible: true, cmd: 'stream.live' },
          { id: 'stream-rec', label: 'Record', activeLabel: 'Stop', icon: 'record', visible: true, cmd: 'capture.record' },
          { id: 'stream-mute', label: 'Mute', activeLabel: 'Muted', icon: 'mute', visible: true, cmd: 'media.mute' },
          { id: 'stream-clip', label: 'Clip', icon: 'clip', visible: true, cmd: 'capture.clip' },
        ],
      },
    ],
  },
  system: {
    sections: [
      {
        id: 'power',
        title: 'Power',
        tiles: [
          { id: 'sys-lock', label: 'Lock', icon: 'lock', visible: true, cmd: 'sys.lock' },
          { id: 'sys-sleep', label: 'Sleep', icon: 'sleep', visible: true, cmd: 'sys.sleep', confirm: true },
          { id: 'sys-restart', label: 'Restart', icon: 'restart', visible: true, cmd: 'sys.restart', confirm: true },
          { id: 'sys-shutdown', label: 'Shut down', icon: 'power', visible: true, cmd: 'sys.shutdown', confirm: true },
        ],
      },
      {
        id: 'sound',
        title: 'Sound',
        tiles: [
          { id: 'sys-mute', label: 'Mute', activeLabel: 'Muted', icon: 'mute', visible: true, cmd: 'media.mute' },
          { id: 'sys-voldown', label: 'Vol down', icon: 'voldown', visible: true, cmd: 'media.volDown' },
          { id: 'sys-volup', label: 'Vol up', icon: 'volup', visible: true, cmd: 'media.volUp' },
          { id: 'sys-ring', label: 'Ring PC', icon: 'ring', visible: true, cmd: 'sys.ring' },
        ],
      },
      {
        id: 'display',
        title: 'Display',
        tiles: [
          { id: 'sys-shot', label: 'Screenshot', icon: 'screenshot', visible: true, cmd: 'capture.screenshot' },
          { id: 'sys-rec', label: 'Record', activeLabel: 'Stop', icon: 'record', visible: true, cmd: 'capture.record' },
          { id: 'sys-night', label: 'Night', activeLabel: 'Night on', icon: 'moon', visible: true, cmd: 'sys.night' },
          { id: 'sys-wake', label: 'Wake', icon: 'wake', visible: true, cmd: 'sys.wake' },
        ],
      },
    ],
  },
}

export const EXTRA_DECK_KEYS = [
  { id: 'prev', label: 'Previous', icon: 'prev', cmd: 'media.prev' },
  { id: 'vol-down', label: 'Vol down', icon: 'voldown', cmd: 'media.volDown' },
  { id: 'vol-up', label: 'Vol up', icon: 'volup', cmd: 'media.volUp' },
  { id: 'present-key', label: 'Present', icon: 'present', cmd: 'nav.present' },
  { id: 'desk-key', label: 'Desk clock', icon: 'clock', cmd: 'nav.desk' },
  { id: 'apps-key', label: 'App windows', icon: 'apps', cmd: 'nav.apps' },
]

export const DEFAULT_APP_WINDOWS = [
  { id: 'win-chat', name: 'Chat app', subtitle: 'Conversations on PC', icon: 'chat', open: true, pending: null, group: 'Phone apps' },
  { id: 'win-gallery', name: 'Gallery', subtitle: 'Recent photos', icon: 'gallery', open: true, pending: null, group: 'Phone apps' },
  { id: 'win-music', name: 'Music', subtitle: 'Media player', icon: 'music', open: false, pending: null, group: 'Phone apps' },
  { id: 'win-notes', name: 'Notes', subtitle: 'Quick notes', icon: 'notes', open: false, pending: null, group: 'Tools' },
  { id: 'win-browser', name: 'Browser', subtitle: 'Open links on PC', icon: 'browser', open: false, pending: null, group: 'Tools' },
]

export const DEFAULT_PRESENT_NOTES = [
  'Slide 1-3: Architecture overview and mobile-to-PC bridge goals.',
  'Walk through live mirror latency under local Wi-Fi before moving to Deck controls.',
  'Pause after benchmarks so the team can verify the 24 ms control round-trip.',
]

export function cloneDeckGroups() {
  return JSON.parse(JSON.stringify(DEFAULT_DECK_GROUPS))
}

export function createDefaultPhase4State() {
  return {
    session: {
      transport: 'LAN',
      latencyMs: null,
      fps: null,
      bitrate: '18 Mbps',
      packetLoss: 0.1,
      quality: 'Auto',
      state: 'live',
      capabilities: {
        webcam: true,
        mirror: true,
        remote: true,
        airMouse: true,
        deck: true,
        gamepad: true,
        appWindows: true,
      },
    },
    camera: {
      active: false,
      facing: 'back',
      resolution: 1080,
      fps: 30,
      quality: 'auto',
      mirrorFront: true,
      zoom: 1,
      minZoom: 1,
      maxZoom: 4,
      torch: false,
      torchSupported: true,
      supports4k: false,
      maxFps: 30,
    },
    scanner: {
      pages: [
        { id: 'scan-1', label: 'Page 1', edges: 'Edges aligned', sizeBytes: 412000 },
      ],
      edgesFound: true,
      adjustingCorners: false,
      docTitle: 'Scanned document.pdf',
      lastSentJobId: null,
    },
    mirror: {
      live: true,
      quality: 'Auto',
      applying: false,
      phoneSound: true,
      darkenScreen: false,
      keepAwake: true,
      recording: false,
      recordingSec: 0,
      edgeCrossing: true,
      lastScreenshotAt: null,
    },
    remote: {
      mode: 'touchpad',
      hintSeen: false,
      touchDirect: false,
      cursorX: 50,
      cursorY: 50,
      touchpadSpeed: 100,
      airMouseHolding: false,
      airMouseSpeed: 65,
      airMouseConsent: false,
      slideIndex: 1,
      slideCount: null,
      notes: [],
      laserOn: false,
      blackScreen: false,
      presentTimerSec: 0,
      presentRunning: false,
    },
    metrics: {
      cpu: 12,
      memory: 48,
      gpu: 31,
      volume: 74,
      pcMicMuted: false,
      pcMuted: false,
      pcPlaying: true,
      nightMode: false,
      streaming: false,
      streamScene: 'Camera',
      desktopAudio: 80,
      streamMic: 72,
      streamMusic: 38,
      stale: false,
    },
    deckByPc: {},
    banking: {
      fingerprintUnlock: true,
      enabled: true,
      chosenApps: ['bank-one', 'chase-demo'],
      pauseAdbBridge: false,
      assistOnDemand: true,
      toastOnPause: true,
    },
    appWindows: DEFAULT_APP_WINDOWS.map((w) => ({ ...w })),
    deskDimmed: false,
    lastCommand: null,
  }
}

export function loadPhase4State() {
  const base = createDefaultPhase4State()
  try {
    const raw = safeStorage.getItem(PHASE4_STORAGE_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return base
    return {
      ...base,
      ...parsed,
      session: { ...base.session, ...(parsed.session || {}) },
      camera: { ...base.camera, ...(parsed.camera || {}) },
      scanner: {
        ...base.scanner,
        ...(parsed.scanner || {}),
        pages: Array.isArray(parsed.scanner?.pages) ? parsed.scanner.pages : base.scanner.pages,
      },
      mirror: { ...base.mirror, ...(parsed.mirror || {}) },
      remote: {
        ...base.remote,
        ...(parsed.remote || {}),
        notes: Array.isArray(parsed.remote?.notes) ? parsed.remote.notes : base.remote.notes,
      },
      metrics: { ...base.metrics, ...(parsed.metrics || {}) },
      deckByPc: parsed.deckByPc && typeof parsed.deckByPc === 'object' ? parsed.deckByPc : {},
      banking: {
        ...base.banking,
        ...(parsed.banking || {}),
        chosenApps: Array.isArray(parsed.banking?.chosenApps)
          ? parsed.banking.chosenApps
          : base.banking.chosenApps,
      },
      appWindows: Array.isArray(parsed.appWindows) && parsed.appWindows.length
        ? parsed.appWindows
        : base.appWindows,
    }
  } catch {
    return base
  }
}

export function savePhase4State(state) {
  try {
    safeStorage.setItem(PHASE4_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage quota errors in ephemeral sandboxes
  }
}

export const PHASE4_LIVE_STORAGE_KEY = 'amethyst.mobile.phase4.live.v2'

export function createEmptyPhase4State() {
  const base = createDefaultPhase4State()
  return {
    ...base,
    session: { state: 'offline', transport: 'LAN', latencyMs: null, fps: 0 },
    metrics: {
      cpu: null,
      memory: null,
      gpu: null,
      volume: 0,
      pcPlaying: false,
      pcMuted: false,
      pcMicMuted: false,
      nightMode: false,
      streaming: false,
      streamConnected: false,
      streamScene: 'Camera',
      desktopAudio: null,
      streamMic: null,
      streamMusic: null,
      runningApps: {},
      appDefaults: {},
    },
    appWindows: [],
  }
}

export function loadLivePhase4State() {
  const base = createEmptyPhase4State()
  try {
    const raw = safeStorage.getItem(PHASE4_LIVE_STORAGE_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return base
    return {
      ...base,
      ...parsed,
      session: { ...base.session, ...(parsed.session || {}) },
      camera: { ...base.camera, ...(parsed.camera || {}) },
      scanner: {
        ...base.scanner,
        ...(parsed.scanner || {}),
        pages: Array.isArray(parsed.scanner?.pages) ? parsed.scanner.pages : [],
      },
      mirror: { ...base.mirror, ...(parsed.mirror || {}) },
      remote: {
        ...base.remote,
        ...(parsed.remote || {}),
        notes: Array.isArray(parsed.remote?.notes) ? parsed.remote.notes : [],
      },
      metrics: { ...base.metrics, ...(parsed.metrics || {}) },
      deckByPc: parsed.deckByPc && typeof parsed.deckByPc === 'object' ? parsed.deckByPc : {},
      banking: {
        ...base.banking,
        ...(parsed.banking || {}),
        chosenApps: Array.isArray(parsed.banking?.chosenApps) ? parsed.banking.chosenApps : [],
      },
      appWindows: Array.isArray(parsed.appWindows) ? parsed.appWindows : [],
    }
  } catch {
    return base
  }
}

export function saveLivePhase4State(state) {
  try {
    safeStorage.setItem(PHASE4_LIVE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage quota errors
  }
}

export function getDeckForPc(deckByPc, pcId) {
  const key = pcId || 'default'
  const existing = deckByPc?.[key]
  const fallback = cloneDeckGroups()
  if (!existing || typeof existing !== 'object') return fallback
  const mainGroup = existing.main || fallback.main
  const firstSection = mainGroup?.sections?.[0]
  if (firstSection?.id === 'media' && Array.isArray(firstSection.tiles) && !firstSection.tiles.some((t) => t.id === 'prev')) {
    firstSection.tiles = [
      { id: 'prev', label: 'Previous', icon: 'prev', visible: true, cmd: 'media.prev' },
      ...firstSection.tiles,
    ]
  }
  return {
    main: mainGroup,
    apps: existing.apps || fallback.apps,
    stream: existing.stream || fallback.stream,
    system: existing.system || fallback.system,
  }
}

export function resetDeckGroup(deckByPc, pcId, group) {
  const key = pcId || 'default'
  const current = getDeckForPc(deckByPc, key)
  const fresh = cloneDeckGroups()
  const nextGroup = fresh[group] || fresh.main
  return {
    ...(deckByPc || {}),
    [key]: {
      ...current,
      [group]: nextGroup,
    },
  }
}

/**
 * Coalesce rapid pointer deltas into one frame-ready delta payload.
 */
export function coalescePointerDelta(pending, dx, dy, seq = 0) {
  const prev = pending || { dx: 0, dy: 0, count: 0, seq }
  return {
    dx: Math.round((prev.dx + dx) * 100) / 100,
    dy: Math.round((prev.dy + dy) * 100) / 100,
    count: prev.count + 1,
    seq: seq + 1,
  }
}

/**
 * Release all active sticks, triggers, and buttons cleanly on disconnect or exit.
 */
export function createNeutralGamepadInput() {
  return {
    leftStick: { x: 0, y: 0 },
    rightStick: { x: 0, y: 0 },
    lt: 0,
    rt: 0,
    pressed: [],
  }
}

/**
 * Deterministic command state machine for Deck & system commands.
 */
export function resolveCommandOutcome({ pcConnected, cmd, bankingActive = false }) {
  if (!pcConnected && cmd !== 'sys.wake' && !cmd.startsWith('nav.')) {
    return { status: 'failed', reason: 'PC offline' }
  }
  if (bankingActive && cmd.startsWith('app.')) {
    return { status: 'paused', reason: 'Paused while banking app is active' }
  }
  return { status: 'done', reason: 'Sent' }
}

export function formatDurationClock(totalSec) {
  const safe = Math.max(0, Math.floor(totalSec || 0))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function formatLiveClock(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput)
  const h = d.getHours()
  const m = String(d.getMinutes()).padStart(2, '0')
  const hour12 = h % 12 || 12
  return `${hour12}:${m}`
}

export function formatLiveDate(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput)
  try {
    return d.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
  } catch {
    return 'Today'
  }
}

const DEG_TO_RAD = Math.PI / 180
const AIR_DEAD_ZONE_RAD_SEC = 0.04
const AIR_SMOOTHING_ALPHA = 0.35
const AIR_BASE_PX_PER_RAD = 1800
const AIR_SNAP_ZERO_EPS = 0.005

/**
 * NectarLink-matched gyroscope pointer filter for WebView `devicemotion`.
 * Uses real `dtSec`, continuous radial deadzone, exponential smoothing,
 * snap-to-zero, and sub-pixel remainder accumulation.
 */
export function createAirMouseFilter() {
  let smoothX = 0
  let smoothY = 0
  let remX = 0
  let remY = 0
  let biasX = 0
  let biasY = 0
  let calCount = 0
  let lastMs = 0

  return {
    reset() {
      smoothX = 0
      smoothY = 0
      remX = 0
      remY = 0
      biasX = 0
      biasY = 0
      calCount = 0
      lastMs = 0
    },
    step(rate, nowMs = performance.now(), sensitivity = 1.0) {
      if (!rate || (rate.alpha == null && rate.beta == null && rate.gamma == null)) {
        return { dx: 0, dy: 0 }
      }
      const wx = Number(rate.beta || 0) * DEG_TO_RAD
      const wy = Number(rate.gamma || 0) * DEG_TO_RAD
      const wz = Number(rate.alpha || 0) * DEG_TO_RAD
      if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) {
        return { dx: 0, dy: 0 }
      }

      const dtSec = lastMs === 0 || nowMs <= lastMs
        ? 0.02
        : Math.max(0.001, Math.min(0.1, (nowMs - lastMs) / 1000))
      lastMs = nowMs

      const rawX = -(wz + wy)
      const rawY = -wx

      if (calCount < 10 && Math.hypot(rawX, rawY) < 0.25) {
        calCount += 1
        biasX += (rawX - biasX) / calCount
        biasY += (rawY - biasY) / calCount
        return { dx: 0, dy: 0 }
      }

      const cx = rawX - biasX
      const cy = rawY - biasY
      const mag = Math.hypot(cx, cy)
      let dzX = 0
      let dzY = 0
      if (mag > AIR_DEAD_ZONE_RAD_SEC && mag > 0) {
        const factor = (mag - AIR_DEAD_ZONE_RAD_SEC) / mag
        dzX = cx * factor
        dzY = cy * factor
      }

      smoothX += AIR_SMOOTHING_ALPHA * (dzX - smoothX)
      smoothY += AIR_SMOOTHING_ALPHA * (dzY - smoothY)

      if (dzX === 0 && dzY === 0 && Math.hypot(smoothX, smoothY) < AIR_SNAP_ZERO_EPS) {
        smoothX = 0
        smoothY = 0
        return { dx: 0, dy: 0 }
      }

      const sens = Math.max(0.25, Math.min(2.5, Number(sensitivity) || 1.0))
      const scale = dtSec * AIR_BASE_PX_PER_RAD * sens
      remX += Math.max(-4000, Math.min(4000, smoothX * scale))
      remY += Math.max(-4000, Math.min(4000, smoothY * scale))
      const dx = Math.trunc(remX)
      const dy = Math.trunc(remY)
      remX -= dx
      remY -= dy
      return { dx, dy }
    },
  }
}
