import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const memory = new Map()
const mockStorage = {
  get length() {
    return memory.size
  },
  key: (i) => Array.from(memory.keys())[i] ?? null,
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => { memory.set(k, String(v)) },
  removeItem: (k) => { memory.delete(k) },
  clear: () => { memory.clear() },
}
globalThis.localStorage = mockStorage
globalThis.window = { localStorage: mockStorage }

const {
  PHASE5_STORAGE_KEY,
  SHORTCUT_DEFINITIONS,
  computeLocalStorageBytes,
  createDefaultPhase5State,
  evaluateDoctorChecks,
  formatByteSize,
  getShortcutAvailability,
  loadPhase5State,
  maskSecretKey,
  resolveSurfaceState,
  runDoctorCheckWithTimeout,
  savePhase5State,
  summarizeDoctorChecks,
} = await import('../src/mobile/phase5/phase5Data.js')

const {
  getBannerSwapVariants,
  getPushPageVariants,
  getSheetVariants,
  getTabSlideVariants,
  isReducedMotionActive,
} = await import('../src/mobile/motionTokens.js')

test('Doctor checks evaluate healthy, relayed, offline, and battery states', () => {
  const defaults = createDefaultPhase5State().doctor

  const healthy = evaluateDoctorChecks({
    pcConnected: true,
    networkOnline: true,
    transport: 'direct',
    doctorState: defaults,
    now: 1000,
  })
  assert.equal(summarizeDoctorChecks(healthy, { networkOnline: true, pcConnected: true }), 'All checks passed')
  assert.equal(healthy.find((c) => c.id === 'usb')?.status, 'neutral')

  const relayed = evaluateDoctorChecks({
    pcConnected: true,
    networkOnline: true,
    transport: 'relayed',
    doctorState: { ...defaults, relayEnabled: true, batteryMode: 'optimized', bluetoothPresent: false },
    now: 2000,
  })
  assert.equal(relayed.find((c) => c.id === 'bluetooth'), undefined)
  assert.equal(relayed.find((c) => c.id === 'localNetwork')?.detail, 'Relay, not local')
  assert.equal(relayed.find((c) => c.id === 'encryption')?.detail, 'TLS 1.2 (relay edge)')
  assert.equal(relayed.find((c) => c.id === 'battery')?.status, 'warn')
  assert.equal(summarizeDoctorChecks(relayed), '4 items need attention')

  const offlineDisconnected = evaluateDoctorChecks({
    pcConnected: false,
    networkOnline: false,
    transport: 'direct',
    doctorState: { ...defaults, relayEnabled: true },
    now: 3000,
  })
  assert.equal(offlineDisconnected.find((c) => c.id === 'encryption')?.status, 'unknown')
  assert.equal(offlineDisconnected.find((c) => c.id === 'relay')?.status, 'fail')
  assert.equal(
    summarizeDoctorChecks(offlineDisconnected, { networkOnline: false, pcConnected: false }),
    'Connection unavailable'
  )
})

test('runDoctorCheckWithTimeout enforces per-check timeout and AbortController cancellation', async () => {
  const fast = await runDoctorCheckWithTimeout(async () => 'ok', 100)
  assert.deepEqual(fast, { timedOut: false, aborted: false, result: 'ok' })

  const timedOut = await runDoctorCheckWithTimeout(
    () => new Promise((resolve) => setTimeout(() => resolve('late'), 150)),
    20
  )
  assert.equal(timedOut.timedOut, true)
  assert.equal(timedOut.aborted, false)

  const controller = new AbortController()
  const pending = runDoctorCheckWithTimeout(
    () => new Promise((resolve) => setTimeout(() => resolve('later'), 150)),
    200,
    controller.signal
  )
  controller.abort()
  const aborted = await pending
  assert.equal(aborted.aborted, true)
})

test('secret key masking exposes only last 4 uppercase chars', () => {
  assert.equal(maskSecretKey(''), '')
  assert.equal(maskSecretKey('   '), '')
  assert.equal(maskSecretKey('AIzaSyExampleKey9a4f'), '•••• 9A4F')
})

test('local storage byte helper counts amethyst keys and formats sizes', () => {
  mockStorage.clear()
  mockStorage.setItem(PHASE5_STORAGE_KEY, '{"ok":true}')
  mockStorage.setItem('unrelated.key', 'ignored-content-long-string')
  const bytes = computeLocalStorageBytes({ extraCacheBytes: 2048 })
  const expectedAmethystBytes = (PHASE5_STORAGE_KEY.length + '{"ok":true}'.length) * 2
  assert.equal(bytes, 2048 + expectedAmethystBytes)
  assert.equal(formatByteSize(512), '512 B')
  assert.equal(formatByteSize(4.8 * 1024 * 1024), '4.8 MB')
})

test('shortcut availability resolves paired, prerequisite missing, listener denied, unsupported, and added states', () => {
  const state = createDefaultPhase5State()
  const clip = SHORTCUT_DEFINITIONS.find((d) => d.id === 'send-clipboard')
  const usbOnly = SHORTCUT_DEFINITIONS.find((d) => d.id === 'usb-only')
  const nowPlaying = SHORTCUT_DEFINITIONS.find((d) => d.id === 'now-playing')
  const selectedText = SHORTCUT_DEFINITIONS.find((d) => d.id === 'selected-text')

  assert.equal(
    getShortcutAvailability(clip, { pcConnected: false, shortcutsState: state.shortcuts, doctorState: state.doctor }).status,
    'prerequisite_missing'
  )
  assert.equal(
    getShortcutAvailability(usbOnly, {
      pcConnected: true,
      shortcutsState: state.shortcuts,
      doctorState: { ...state.doctor, usbSupported: false },
    }).status,
    'unsupported'
  )
  assert.equal(
    getShortcutAvailability(nowPlaying, {
      pcConnected: true,
      shortcutsState: { ...state.shortcuts, notificationListenerGranted: false },
      doctorState: state.doctor,
    }).status,
    'permission_denied'
  )
  assert.equal(
    getShortcutAvailability(selectedText, {
      pcConnected: true,
      shortcutsState: { ...state.shortcuts, processTextSupported: false },
      doctorState: state.doctor,
    }).disabled,
    true
  )

  const addedRes = getShortcutAvailability(clip, {
    pcConnected: true,
    pcName: 'cavelinux',
    shortcutsState: {
      ...state.shortcuts,
      items: { ...state.shortcuts.items, 'send-clipboard': { status: 'added_now', addedAt: 123 } },
    },
    doctorState: state.doctor,
  })
  assert.equal(addedRes.actionLabel, 'Added')
  assert.equal(addedRes.status, 'added_now')
})

test('Phase 05 state persistence restores settings across reloads', () => {
  mockStorage.clear()
  const base = createDefaultPhase5State()
  base.appearance.textSize = 'large'
  base.appearance.reducedMotion = 'on'
  base.pcPhoneToggles.enabled = false
  base.notifications.channels.transfers.enabled = false
  savePhase5State(base)

  const restored = loadPhase5State()
  assert.equal(restored.appearance.textSize, 'large')
  assert.equal(restored.appearance.reducedMotion, 'on')
  assert.equal(restored.pcPhoneToggles.enabled, false)
  assert.equal(restored.notifications.channels.transfers.enabled, false)
})

test('resolveSurfaceState obeys exact Phase 05 precedence', () => {
  assert.equal(
    resolveSurfaceState({ permissionDenied: true, error: 'boom', offline: true, loading: true, empty: true, noResults: true }),
    'permission_denied'
  )
  assert.equal(resolveSurfaceState({ error: 'boom', offline: true, loading: true }), 'error')
  assert.equal(resolveSurfaceState({ offline: true, loading: true }), 'offline')
  assert.equal(resolveSurfaceState({ loading: true, empty: true }), 'loading')
  assert.equal(resolveSurfaceState({ empty: true, noResults: true }), 'empty')
  assert.equal(resolveSurfaceState({ noResults: true }), 'no_results')
  assert.equal(resolveSurfaceState({}), 'content')
})

test('motionTokens honors reduced motion overrides and avoids layout translation under reduced mode', () => {
  assert.equal(isReducedMotionActive('on'), true)
  assert.equal(isReducedMotionActive('off'), false)

  const tabNormal = getTabSlideVariants(false)
  const tabReduced = getTabSlideVariants(true)
  assert.equal(tabNormal.enter(1).x, 18)
  assert.equal(tabReduced.enter.x, undefined)

  const pageNormal = getPushPageVariants(false)
  const pageReduced = getPushPageVariants(true)
  assert.equal(pageNormal.initial.x, '100%')
  assert.equal(pageReduced.initial.x, undefined)

  const sheetReduced = getSheetVariants(true)
  const bannerReduced = getBannerSwapVariants(true)
  assert.equal(sheetReduced.initial.y, undefined)
  assert.equal(bannerReduced.initial.y, undefined)
})

test('Companion, ConfirmScreen, and Phase 05 modules obey navigation, mock-free, and 60fps CSS contracts', () => {
  const mobileRoot = new URL('../src/mobile/', import.meta.url).pathname
  const phase5Dir = join(mobileRoot, 'phase5')
  const companionSrc = readFileSync(join(mobileRoot, 'Companion.jsx'), 'utf8')
  const confirmSrc = readFileSync(join(mobileRoot, 'phase2/ConfirmScreen.jsx'), 'utf8')
  const appSrc = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')

  const requiredRoutes = [
    '/settings',
    '/settings/doctor',
    '/settings/notifications',
    '/help/states',
    '/settings/shortcuts',
    '/settings/account',
    '/settings/library',
    '/settings/tasks',
    '/settings/pc',
    '/settings/appearance',
    '/help',
    '/help/usb',
    '/permissions',
    '/home/no-pc',
  ]
  for (const r of requiredRoutes) {
    assert.ok(companionSrc.includes(`'${r}'`), `Companion.jsx missing route ${r}`)
  }
  assert.ok(appSrc.includes('help|permissions'), 'App.jsx missing help/permissions deep-link pattern')

  for (const act of ['unpair-pc', 'clear-library-cache', 'disconnect-todo', 'remove-provider-key']) {
    assert.ok(confirmSrc.includes(act), `ConfirmScreen missing confirmation ${act}`)
  }

  // Zero raw form/button elements and zero /api/ fetches in phase5/
  const p5Files = readdirSync(phase5Dir)
  for (const fname of p5Files) {
    const content = readFileSync(join(phase5Dir, fname), 'utf8')
    assert.ok(!/\/api\//.test(content), `${fname} contains forbidden /api/ reference`)
    if (fname.endsWith('.jsx')) {
      assert.ok(!/<(button|input|select|textarea)[\s>]/.test(content), `${fname} uses raw HTML control instead of AppButton/Input/Switch`)
    }
    if (fname.endsWith('.css')) {
      const codeLines = content
        .split('\n')
        .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
        .join('\n')
      assert.ok(!/transition:\s*all\b/.test(codeLines), `${fname} uses forbidden transition: all`)
      assert.ok(
        !/transition\s*:[^;]*\b(width|height|top|left|right|bottom|margin|padding|box-shadow|filter|background-size)\b/.test(codeLines),
        `${fname} animates forbidden non-compositor CSS property`
      )
    }
  }
})
