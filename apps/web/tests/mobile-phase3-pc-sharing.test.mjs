import test from 'node:test'
import assert from 'node:assert/strict'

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
  enqueue,
  pause,
  resume,
  retry,
  cancel,
  clear,
  drainOfflineQueue,
  tickTransfer,
  getInitialTransferQueue,
  loadTransferQueue,
  normalizeTransferJob,
  saveTransferQueue,
} = await import('../src/mobile/phase3/transferEngine.js')

const {
  CLIPBOARD_UNPINNED_CAP,
  INITIAL_PINNED_FOLDERS,
  PC_DIRECTORY_TREE,
  PC_QUICK_LOCATIONS,
  appendClip,
  createTimelineEvent,
  deduplicateContacts,
  formatPhoneDisplay,
  isEmergencyNumber,
  isValidDialNumber,
  runConnectionAction,
  togglePinnedFolder,
} = await import('../src/mobile/phase3/phase3Data.js')

test('transfer queue pauses and resumes from stored token without resetting progress', () => {
  const initial = getInitialTransferQueue('cavelinux')
  const working = initial.find((j) => j.id === 'tx-design-zip')
  assert.equal(working.status, 'working')
  const paused = pause(initial, 'tx-design-zip')
  const pausedJob = paused.find((j) => j.id === 'tx-design-zip')
  assert.equal(pausedJob.status, 'paused')
  assert.equal(pausedJob.progress, 68)
  assert.equal(pausedJob.resumeToken, working.resumeToken)

  const resumed = resume(paused, 'tx-design-zip', { pcConnected: true })
  const resumedJob = resumed.find((j) => j.id === 'tx-design-zip')
  assert.equal(resumedJob.status, 'working')
  assert.equal(resumedJob.progress, 68)
  assert.equal(resumedJob.transferredBytes, working.transferredBytes)
})

test('transfer queue retries failed transfer, increments retryCount, and verifies checksum on complete', () => {
  const initial = getInitialTransferQueue('cavelinux')
  const pausedFirst = pause(initial, 'tx-design-zip')
  const retried = retry(pausedFirst, 'tx-video-mp4', { pcConnected: true })
  const job = retried.find((j) => j.id === 'tx-video-mp4')
  assert.equal(job.status, 'working')
  assert.equal(job.error, null)
  assert.equal(job.retryCount, 2)

  const { queue: finished, completedJob } = tickTransfer(retried, 'tx-video-mp4', job.size)
  assert.ok(completedJob)
  assert.equal(completedJob.status, 'complete')
  assert.equal(completedJob.verified, true)
  assert.equal(completedJob.progress, 100)
  assert.equal(finished.find((j) => j.id === 'tx-video-mp4').verified, true)
})

test('offline queue persists across reload and drains when PC reconnects', () => {
  localStorage.clear()
  const base = getInitialTransferQueue('cavelinux')
  const { queue: withOffline, added } = enqueue(
    base,
    [{ fileName: 'offline-note.m4a', size: 204800, kind: 'audio', direction: 'phone-to-pc' }],
    { pcConnected: false }
  )
  assert.equal(added.length, 1)
  assert.equal(added[0].status, 'offline')

  saveTransferQueue(withOffline)
  const reloaded = loadTransferQueue('cavelinux')
  assert.equal(reloaded.find((j) => j.fileName === 'offline-note.m4a').status, 'offline')

  const pausedActive = pause(reloaded, 'tx-design-zip')
  const drained = drainOfflineQueue(pausedActive, { pcConnected: true })
  const promoted = drained.find((j) => j.fileName === 'offline-note.m4a')
  assert.equal(promoted.status, 'working')

  const skipped = enqueue(drained, [{ fileName: 'offline-note.m4a', size: 1024 }], {
    pcConnected: true,
    duplicatePolicy: 'skip',
  })
  assert.equal(skipped.added.length, 0)

  const keptBoth = enqueue(drained, [{ fileName: 'offline-note.m4a', size: 1024 }], {
    pcConnected: true,
    duplicatePolicy: 'keep-both',
  })
  assert.equal(keptBoth.added[0].fileName, 'offline-note (2).m4a')

  const cancelled = cancel(keptBoth.queue, keptBoth.added[0].id)
  assert.equal(cancelled.some((j) => j.id === keptBoth.added[0].id), false)
  const clearedComplete = clear(cancelled, 'complete')
  assert.equal(clearedComplete.some((j) => j.status === 'complete'), false)
})

test('clipboard enforces 50 unpinned cap while keeping pinned clips exempt and sorted first', () => {
  let clips = [
    { id: 'pin-1', type: 'text', preview: 'Pinned key', pinned: true, createdAt: 1 },
  ]
  for (let i = 1; i <= 55; i += 1) {
    clips = appendClip(clips, {
      id: `clip-${i}`,
      type: 'text',
      preview: `Clip ${i}`,
      pinned: false,
      createdAt: i + 10,
    })
  }
  const pinned = clips.filter((c) => c.pinned)
  const unpinned = clips.filter((c) => !c.pinned)
  assert.equal(pinned.length, 1)
  assert.equal(unpinned.length, CLIPBOARD_UNPINNED_CAP)
  assert.equal(clips[0].id, 'pin-1')
  assert.equal(createTimelineEvent({ type: 'clipboard', title: 'Secret', sensitive: true }), null)
})

test('dial validation, emergency detection, contact deduplication, and action wrapper', () => {
  assert.equal(formatPhoneDisplay('+919876543210'), '+91 98765 43210')
  assert.equal(isEmergencyNumber('112'), true)
  assert.equal(isEmergencyNumber('911'), true)
  assert.equal(isEmergencyNumber('+919876543210'), false)
  assert.equal(isValidDialNumber('112'), true)
  assert.equal(isValidDialNumber('12'), false)

  const deduped = deduplicateContacts([
    { id: '1', name: 'Asha', number: '+91 98765 43210' },
    { id: '2', name: 'Asha dup', number: '+919876543210' },
  ])
  assert.equal(deduped.length, 1)

  let called = ''
  const offlineRes = runConnectionAction({
    pcConnected: false,
    requiresPc: true,
    replayableOffline: true,
    onQueueOffline: () => { called = 'queued' },
  })
  assert.equal(offlineRes, 'queued-offline')
  assert.equal(called, 'queued')
})

test('quick locations expose Home/Downloads/Documents/Desktop/Pictures and normalizeTransferJob preserves preview metadata', () => {
  const locNames = new Set(PC_QUICK_LOCATIONS.map((l) => l.name))
  for (const required of ['Home', 'Downloads', 'Documents', 'Desktop', 'Pictures']) {
    assert.equal(locNames.has(required), true)
  }
  const rootNames = new Set(PC_DIRECTORY_TREE['/'].map((e) => e.name))
  for (const required of ['Downloads', 'Documents', 'Desktop', 'Pictures']) {
    assert.equal(rootNames.has(required), true)
  }
  const job = normalizeTransferJob({
    id: 'tx-py',
    fileName: 'probe.py',
    kind: 'code',
    thumbUrl: 'http://127.0.0.1:8000/api/remote/files/thumbnail/probe.py',
    path: '/Desktop/probe.py',
    remoteName: 'probe.py',
    size: 4096,
    status: 'complete',
  })
  assert.equal(job.ext, 'py')
  assert.equal(job.kind, 'code')
  assert.equal(job.path, '/Desktop/probe.py')
  assert.equal(job.remoteName, 'probe.py')
  assert.match(job.thumbUrl, /thumbnail\/probe\.py/)

  assert.equal(INITIAL_PINNED_FOLDERS[0].overlayType, 'shared')
  const withDesktop = togglePinnedFolder(INITIAL_PINNED_FOLDERS, { name: 'Desktop', path: '/Desktop' })
  assert.equal(withDesktop.some((p) => p.path === '/Desktop'), true)
  const withoutDesktop = togglePinnedFolder(withDesktop, { name: 'Desktop', path: '/Desktop' })
  assert.equal(withoutDesktop.some((p) => p.path === '/Desktop'), false)
})

