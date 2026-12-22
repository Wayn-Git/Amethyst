import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const memory = new Map()
const mockStorage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => { memory.set(k, String(v)) },
  removeItem: (k) => memory.delete(k),
  clear: () => { memory.clear() },
}
globalThis.localStorage = mockStorage
globalThis.window = { localStorage: mockStorage }

const {
  coalescePointerDelta,
  createDefaultPhase4State,
  createNeutralGamepadInput,
  formatDurationClock,
  formatLiveClock,
  getDeckForPc,
  loadPhase4State,
  resetDeckGroup,
  resolveCommandOutcome,
  savePhase4State,
} = await import('../src/mobile/phase4/phase4Data.js')

const { enqueue, getInitialTransferQueue } = await import('../src/mobile/phase3/transferEngine.js')

test('pointer coalescer accumulates deltas within a single animation frame', () => {
  let pending = coalescePointerDelta(null, 4.2, -1.5, 0)
  pending = coalescePointerDelta(pending, 3.8, 2.0, pending.seq)
  assert.equal(pending.dx, 8)
  assert.equal(pending.dy, 0.5)
  assert.equal(pending.count, 2)
})

test('gamepad neutral input releases all sticks, triggers, and buttons cleanly', () => {
  const neutral = createNeutralGamepadInput()
  assert.deepEqual(neutral, {
    leftStick: { x: 0, y: 0 },
    rightStick: { x: 0, y: 0 },
    lt: 0,
    rt: 0,
    pressed: [],
  })
})

test('per-PC deck layout supports custom edits and single-group reset', () => {
  const initial = getDeckForPc({}, 'pc-alpha')
  initial.main.sections[0].tiles[0].visible = false
  const deckByPc = { 'pc-alpha': initial }

  const reset = resetDeckGroup(deckByPc, 'pc-alpha', 'main')
  const after = getDeckForPc(reset, 'pc-alpha')
  assert.equal(after.main.sections[0].tiles[0].visible, true)
  // Does not disturb unrelated groups or PCs
  assert.equal(after.apps.sections.length, initial.apps.sections.length)
})

test('command outcome fails offline except wake/nav and respects banking pause', () => {
  const offlineMedia = resolveCommandOutcome({ pcConnected: false, cmd: 'media.playPause' })
  assert.equal(offlineMedia.status, 'failed')

  const offlineWake = resolveCommandOutcome({ pcConnected: false, cmd: 'sys.wake' })
  assert.equal(offlineWake.status, 'done')

  const bankingApp = resolveCommandOutcome({ pcConnected: true, cmd: 'app.focus', bankingActive: true })
  assert.equal(bankingApp.status, 'paused')
})

test('banking pause state persists and restores across reloads', () => {
  mockStorage.clear()
  const base = createDefaultPhase4State()
  base.banking.enabled = false
  base.banking.chosenApps = ['bank-one']
  savePhase4State(base)

  const loaded = loadPhase4State()
  assert.equal(loaded.banking.enabled, false)
  assert.deepEqual(loaded.banking.chosenApps, ['bank-one'])
})

test('scanner upload enqueues scanned PDF via Phase 03 transfer contract', () => {
  const idleQueue = getInitialTransferQueue('cavelinux').filter((j) => j.status !== 'working')
  const { queue: onlineQueue, added: onlineAdded } = enqueue(
    idleQueue,
    [{ fileName: 'Scan-1200.pdf', mime: 'application/pdf', kind: 'doc', size: 800000, direction: 'phone-to-pc', source: 'Scanner' }],
    { pcConnected: true }
  )
  assert.equal(onlineAdded.length, 1)
  assert.equal(onlineQueue[0].status, 'working')

  const { queue: offlineQueue } = enqueue(
    idleQueue,
    [{ fileName: 'Scan-offline.pdf', mime: 'application/pdf', kind: 'doc', size: 500000, direction: 'phone-to-pc', source: 'Scanner' }],
    { pcConnected: false }
  )
  assert.equal(offlineQueue[0].status, 'offline')
})

test('clock and duration helpers format time cleanly', () => {
  assert.equal(formatDurationClock(75), '01:15')
  const clock = formatLiveClock(new Date(2026, 5, 1, 14, 7))
  assert.equal(clock, '2:07')
})

test('Companion & ConfirmScreen wire all 16 Phase 04 routes, landscape shell, and confirmations', () => {
  const companionSrc = readFileSync(new URL('../src/mobile/Companion.jsx', import.meta.url), 'utf8')
  const confirmSrc = readFileSync(new URL('../src/mobile/phase2/ConfirmScreen.jsx', import.meta.url), 'utf8')

  const requiredRoutes = [
    '/pc/camera',
    '/pc/scanner',
    '/pc/mirror',
    '/pc/remote',
    '/pc/remote/air-mouse',
    '/pc/remote/present',
    '/pc/screen',
    '/pc/deck',
    '/pc/deck/apps',
    '/pc/deck/stream',
    '/pc/deck/system',
    '/pc/deck/edit',
    '/pc/gamepad',
    '/desk',
    '/settings/banking',
    '/pc/apps',
  ]
  for (const r of requiredRoutes) {
    assert.ok(companionSrc.includes(`'${r}'`), `Companion.jsx missing route ${r}`)
  }
  assert.ok(companionSrc.includes('m2-shell--landscape'), 'Missing landscape container modifier')

  for (const act of ['end-mirror-recording', 'end-present', 'reset-deck']) {
    assert.ok(confirmSrc.includes(act), `ConfirmScreen missing confirmation ${act}`)
  }
})

test('Fullscreen media player prefers site icon in tabs, exposes in-place phone video player, and keeps top safe-area clearance', () => {
  const mediaSrc = readFileSync(new URL('../src/mobile/phase4/MediaConsoleCard.jsx', import.meta.url), 'utf8')
  const phase4Css = readFileSync(new URL('../src/mobile/phase4/phase4.css', import.meta.url), 'utf8')
  const homeSrc = readFileSync(new URL('../src/mobile/phase2/HomeTab.jsx', import.meta.url), 'utf8')
  const photosScreenSrc = readFileSync(new URL('../src/mobile/phase3/PhotosScreen.jsx', import.meta.url), 'utf8')
  const desktopPhotosSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubPhotosSection.jsx', import.meta.url), 'utf8')
  const manifestSrc = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
  const liveBridgeSrc = readFileSync(new URL('../src/mobile/liveBridge.js', import.meta.url), 'utf8')
  const nativePluginSrc = readFileSync(
    new URL('../android/app/src/main/java/app/amethyst/companion/NativePhonePlugin.java', import.meta.url),
    'utf8'
  )

  assert.ok(mediaSrc.includes('const tabThumbUrl = sess.siteIconUrl || activeAppIconUrl || sess.artworkUrl'))
  assert.ok(mediaSrc.includes('Play on this phone'))
  assert.ok(mediaSrc.includes('Play audio on phone'))
  assert.ok(mediaSrc.includes('m4-phone-player-shell'))
  assert.ok(mediaSrc.includes('fetchPlayableMediaStream'))
  assert.ok(liveBridgeSrc.includes('sendNativePhotoToPc'))
  assert.ok(nativePluginSrc.includes('case "photos.read":'))
  assert.ok(phase4Css.includes('padding: max(46px, calc(env(safe-area-inset-top, 16px) + 12px))'))
  assert.ok(homeSrc.includes('Sending photo to your PC…'))
  assert.ok(homeSrc.includes('Sent ✓'))
  assert.ok(homeSrc.includes('startPhotoCountdown'))
  assert.ok(homeSrc.includes('PC files, messages and calls'))
  assert.ok(homeSrc.includes('DEFAULT_HOME_SECTIONS'))
  assert.ok(!homeSrc.includes('m2-pc-link'))
  assert.ok(!homeSrc.includes('m2-dial-aura'))
  assert.ok(!homeSrc.includes('m2-dial-rim'))
  assert.ok(manifestSrc.includes('READ_MEDIA_VISUAL_USER_SELECTED'))
  assert.ok(nativePluginSrc.includes('mediaLimited'))
  assert.ok(photosScreenSrc.includes('Always allow all'))
  assert.ok(desktopPhotosSrc.includes('Always allow all'))
})
