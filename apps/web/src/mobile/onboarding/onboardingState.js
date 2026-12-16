import { safeStorage } from '../../lib/storage.js'

export const ONBOARDING_STORAGE_KEY = 'amethyst.onboarding.phase1.v1'

export const INITIAL_PERMISSIONS = [
  { key: 'notifications', label: 'Notifications', reason: 'Mirror and reply from PC', icon: 'bell', state: 'unasked', actionLabel: 'Allow', required: true },
  { key: 'sms_contacts', label: 'SMS and contacts', reason: 'Messages on PC', icon: 'msg', state: 'unasked', actionLabel: 'Allow' },
  { key: 'phone_calls', label: 'Phone and call log', reason: 'Calls on PC', icon: 'call', state: 'unasked', actionLabel: 'Allow' },
  { key: 'camera', label: 'Camera', reason: 'Scan and webcam', icon: 'cam', state: 'unasked', actionLabel: 'Allow', required: true },
  { key: 'microphone', label: 'Microphone', reason: 'Recorder and PC mic', icon: 'mic', state: 'unasked', actionLabel: 'Allow' },
  { key: 'photos_videos', label: 'Photos and videos', reason: 'Browse from PC', icon: 'img', state: 'unasked', actionLabel: 'Allow', required: true },
  { key: 'files', label: 'Files', reason: 'Phone storage on PC', icon: 'folder', state: 'unasked', actionLabel: 'Allow', required: true },
  { key: 'nearby_devices', label: 'Nearby devices', reason: 'Pairing and wake', icon: 'bt', state: 'unasked', actionLabel: 'Allow', required: true },
  { key: 'battery', label: 'Unrestricted battery', reason: 'Stay connected', icon: 'power', state: 'unasked', actionLabel: 'Allow' },
  { key: 'accessibility', label: 'Accessibility', reason: 'Control from PC', icon: 'pad', state: 'unasked', actionLabel: 'Allow' },
  { key: 'usage_access', label: 'Usage access', reason: 'Banking pause', icon: 'shield', state: 'unasked', actionLabel: 'Allow' },
  { key: 'wireless_debug', label: 'Wireless debugging', reason: 'Elevated features', icon: 'usb', state: 'setup', actionLabel: 'Set up' },
]

export const VALID_STEPS = new Set([
  'welcome',
  'pair',
  'camera_off',
  'code',
  'connecting',
  'pair_fail',
  'setup',
  'gemini',
  'drive',
  'todo',
  'models',
  'done',
  'permissions',
  'help',
])

const DEFAULT_STATE = {
  step: 'welcome',
  path: null, // 'pc' | 'phone'
  pcName: 'Desktop PC',
  pairingCode: '482 913',
  pairingTransport: 'wifi', // 'wifi' | 'usb'
  pairErrorTitle: 'Pairing timed out',
  pairErrorBody: 'The PC didn’t answer in time.',
  geminiConfigured: false,
  driveConfigured: false,
  driveSkipped: false,
  todoConnected: false,
  todoSkipped: false,
  connectedModels: [],
  permissions: INITIAL_PERMISSIONS,
}

export function loadOnboardingState() {
  try {
    const raw = safeStorage.getItem(ONBOARDING_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_STATE, permissions: INITIAL_PERMISSIONS.map((p) => ({ ...p })) }
    const parsed = JSON.parse(raw)
    const step = VALID_STEPS.has(parsed?.step) ? parsed.step : 'welcome'
    const savedPerms = Array.isArray(parsed?.permissions) ? parsed.permissions : []
    const permByKey = new Map(savedPerms.map((p) => [p.key, p.state]))
    const permissions = INITIAL_PERMISSIONS.map((p) => ({
      ...p,
      state: ['allowed', 'denied', 'unasked', 'setup'].includes(permByKey.get(p.key))
        ? permByKey.get(p.key)
        : p.state,
    }))
    return {
      ...DEFAULT_STATE,
      step,
      path: parsed?.path === 'pc' || parsed?.path === 'phone' ? parsed.path : null,
      pcName: typeof parsed?.pcName === 'string' && parsed.pcName ? parsed.pcName : 'Desktop PC',
      pairingCode: typeof parsed?.pairingCode === 'string' && parsed.pairingCode ? parsed.pairingCode : '482 913',
      pairingTransport: parsed?.pairingTransport === 'usb' ? 'usb' : 'wifi',
      pairErrorTitle: typeof parsed?.pairErrorTitle === 'string' && parsed.pairErrorTitle ? parsed.pairErrorTitle : DEFAULT_STATE.pairErrorTitle,
      pairErrorBody: typeof parsed?.pairErrorBody === 'string' && parsed.pairErrorBody ? parsed.pairErrorBody : DEFAULT_STATE.pairErrorBody,
      geminiConfigured: Boolean(parsed?.geminiConfigured),
      driveConfigured: Boolean(parsed?.driveConfigured),
      driveSkipped: Boolean(parsed?.driveSkipped),
      todoConnected: Boolean(parsed?.todoConnected),
      todoSkipped: Boolean(parsed?.todoSkipped),
      connectedModels: Array.isArray(parsed?.connectedModels)
        ? parsed.connectedModels.filter((m) => typeof m === 'string')
        : [],
      permissions,
    }
  } catch {
    return { ...DEFAULT_STATE, permissions: INITIAL_PERMISSIONS.map((p) => ({ ...p })) }
  }
}

export function saveOnboardingState(state) {
  try {
    // Store only non-secret step & status metadata; keys stay in secureStorage.
    const safeSnapshot = {
      step: VALID_STEPS.has(state.step) ? state.step : 'welcome',
      path: state.path || null,
      pcName: state.pcName || 'Desktop PC',
      pairingCode: state.pairingCode || '482 913',
      pairingTransport: state.pairingTransport === 'usb' ? 'usb' : 'wifi',
      pairErrorTitle: state.pairErrorTitle || DEFAULT_STATE.pairErrorTitle,
      pairErrorBody: state.pairErrorBody || DEFAULT_STATE.pairErrorBody,
      geminiConfigured: Boolean(state.geminiConfigured),
      driveConfigured: Boolean(state.driveConfigured),
      driveSkipped: Boolean(state.driveSkipped),
      todoConnected: Boolean(state.todoConnected),
      todoSkipped: Boolean(state.todoSkipped),
      connectedModels: Array.isArray(state.connectedModels) ? state.connectedModels : [],
      permissions: (state.permissions || INITIAL_PERMISSIONS).map((p) => ({
        key: p.key,
        state: p.state,
      })),
    }
    safeStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(safeSnapshot))
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOnboardingState() {
  try {
    safeStorage.removeItem(ONBOARDING_STORAGE_KEY)
  } catch {
    // Ignore
  }
}

export function countAllowedPermissions(permissions) {
  return (permissions || []).filter((p) => p.state === 'allowed').length
}

