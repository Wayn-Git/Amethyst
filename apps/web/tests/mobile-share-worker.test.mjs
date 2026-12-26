import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  enqueueShare,
  processQueue,
  processJob,
  clearQueue,
  clearAllShareJobs,
  subscribeQueue,
  setExternalProcessingGuard,
  stopShareQueue,
  reloadShareQueue,
  getShareJobs,
  withPcSyncTimeout,
  SHARE_QUEUE_STORAGE_KEY,
} from '../src/mobile/shareQueue.js'
import { setCustomHttpHandler, clearCustomHttpHandler } from '../src/mobile/nativeHttp.js'
import { saveBundle, clearBundle } from '../src/mobile/bundle.js'
import {
  initCapturePipeline,
  loadSavedItems,
  persistSavedItems,
  refreshSavedItemsFromDb,
  _setDbPersistenceForTest,
  SAVED_ITEMS_STORAGE_KEY,
} from '../src/mobile/capturePipeline.js'
import { safeStorage } from '../src/lib/storage.js'
import { startShareWorker, drainPendingShares } from '../src/mobile/shareWorkerMain.js'
import {
  checkOpenItemTarget,
  requestNotificationPermissionIfNeeded,
  initShareTarget,
  _resetShareTargetForTest,
} from '../src/mobile/shareTarget.js'
import { requestTabSwitch, consumePendingTab } from '../src/mobile/tabNav.js'
import { reconcileHydratedLibraryItems, resolveLibraryItemById } from '../src/mobile/libraryMerge.js'

const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window')
const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

if (typeof globalThis.window === 'undefined') {
  const store = new Map()
  const mockLocalStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  }
  globalThis.window = { localStorage: mockLocalStorage }
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    configurable: true,
    writable: true,
  })
}

const TEST_BUNDLE = {
  device_id: 'test_worker_device_01',
  llm: {
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-20241022',
    api_key: 'sk-ant-fake-worker-test-key',
  },
  composio: {
    api_key: 'comp_fake_worker_test_key',
    user_id: 'test_worker_user',
  },
  drive: {
    root_folder_id: 'drive_root_worker_111',
    inbox_folder_id: 'drive_inbox_worker_222',
  },
  prompts: {
    summary: 'Summarize concisely.',
  },
}

function createOfflineHttpHandler(overrides = {}) {
  return async ({ url, data }) => {
    if (overrides.onRequest) {
      const custom = await overrides.onRequest({ url, data })
      if (custom) return custom
    }
    if (url.includes('instagram.com') || url.includes('instagr.am')) {
      return {
        status: 200,
        data: '<html><meta property="og:title" content="Test Reel Title"><meta property="og:description" content="A helpful reel caption that is long enough to describe the content clearly."></html>',
      }
    }
    if (url.includes('api.fxtwitter.com')) {
      return {
        status: 200,
        data: {
          tweet: {
            text: 'Structured progress updates make background Android saves transparent.',
            author: { screen_name: 'alice', name: 'Alice' },
            media: {},
          },
        },
      }
    }
    if (url.startsWith('https://example.com')) {
      return {
        status: 200,
        data: '<html><head><title>Worker Article</title></head><body><p>Detailed article content about Android foreground services and WebView workers.</p></body></html>',
      }
    }
    if (url.includes('api.anthropic.com')) {
      return {
        status: 200,
        data: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                title: 'Structured Progress Summary',
                summary: 'Concise summary of the shared content.',
                key_points: ['Stage percentages', 'Saved item ID'],
                tags: ['#mobile'],
              }),
            },
          ],
        },
      }
    }
    if (url.includes('GOOGLEDRIVE_FIND_FILE')) {
      return { status: 200, data: { files: [{ id: 'summaries_folder_worker' }] } }
    }
    if (url.includes('GOOGLEDRIVE_CREATE_FILE_FROM_TEXT')) {
      return { status: 200, data: { id: 'drive_file_worker_1' } }
    }
    return { status: 200, data: {} }
  }
}

beforeEach(async () => {
  _setDbPersistenceForTest(null)
  _resetShareTargetForTest()
  if (globalThis.window) {
    delete globalThis.window.__AMETHYST_SHARE_WORKER
    delete globalThis.window.__drainPendingShares
  }
  ;(clearQueue || clearAllShareJobs)()
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)
  setExternalProcessingGuard?.(null)
  await saveBundle(TEST_BUNDLE)
  setCustomHttpHandler(createOfflineHttpHandler())
})

after(async () => {
  stopShareQueue()
  _setDbPersistenceForTest(null)
  _resetShareTargetForTest()
  setExternalProcessingGuard?.(null)
  ;(clearQueue || clearAllShareJobs)()
  clearCustomHttpHandler()
  await clearBundle()
  safeStorage.clear()

  if (prevWindowDesc) {
    Object.defineProperty(globalThis, 'window', prevWindowDesc)
  } else {
    delete globalThis.window
  }
  if (prevLocalStorageDesc) {
    Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc)
  } else {
    delete globalThis.localStorage
  }
})

test('processQueue emits percent stages and itemId for plain-text note', async () => {
  const events = []
  await enqueueShare({ text: 'Buy oat milk', title: '', url: '' }, { autoProcess: false })
  await processQueue({ onProgress: (ev) => events.push(ev) })

  assert.ok(events.length >= 2)
  assert.equal(events.at(-1).percent, 100)
  assert.equal(events.at(-1).state, 'completed')
  assert.ok(events.at(-1).itemId)

  const saved = loadSavedItems()
  assert.ok(saved.some((item) => item.id === events.at(-1).itemId))
})

test('processJob emits 20 -> 100 stages and itemId for note route', async () => {
  const events = []
  const job = await enqueueShare('Remember to water plants', { autoProcess: false, route: 'note' })
  assert.equal(job.route, 'note')

  await processQueue({ onProgress: (ev) => events.push(ev) })

  const percents = events.map((e) => e.percent).filter((p) => typeof p === 'number')
  assert.deepEqual(percents, [20, 100])
  assert.equal(events.at(-1).state, 'completed')
  assert.ok(events.at(-1).itemId)
  assert.equal(job.itemId, events.at(-1).itemId)

  const saved = loadSavedItems()
  assert.ok(saved.some((item) => item.id === events.at(-1).itemId && item.kind === 'note'))
})

test('processQueue emits monotonic percentages (15 -> 40 -> 70 -> 90 -> 100) and itemId for summary URL', async () => {
  const events = []
  const job = await enqueueShare('https://example.com/android-worker', { autoProcess: false })
  assert.equal(job.route, 'summary')

  await processQueue({ onProgress: (ev) => events.push(ev) })

  const percents = events.map((e) => e.percent).filter((p) => typeof p === 'number')
  for (let i = 1; i < percents.length; i++) {
    assert.ok(percents[i] >= percents[i - 1], `non-monotonic percent ${percents[i]} < ${percents[i - 1]}`)
  }
  assert.deepEqual([...new Set(percents)], [15, 40, 70, 90, 100])
  assert.equal(events.at(-1).state, 'completed')
  assert.ok(events.at(-1).itemId)
  assert.equal(job.itemId, events.at(-1).itemId)

  const saved = loadSavedItems()
  assert.ok(saved.some((item) => item.id === events.at(-1).itemId))
})

test('processQueue emits monotonic percentages for URL inbox share and passes itemId', async () => {
  const events = []
  const job = await enqueueShare(
    { text: 'https://x.com/alice/status/123', title: '', url: 'https://x.com/alice/status/123' },
    { autoProcess: false }
  )
  assert.equal(job.route, 'inbox')

  await processQueue({ onProgress: (ev) => events.push(ev) })

  const percents = events.map((e) => e.percent).filter((p) => typeof p === 'number')
  for (let i = 1; i < percents.length; i++) {
    assert.ok(percents[i] >= percents[i - 1], `non-monotonic percent ${percents[i]} < ${percents[i - 1]}`)
  }
  assert.deepEqual([...new Set(percents)], [15, 40, 70, 90, 100])
  assert.equal(events.at(-1).state, 'completed')
  assert.ok(events.at(-1).itemId)
  assert.equal(job.itemId, events.at(-1).itemId)

  const saved = loadSavedItems()
  assert.ok(saved.some((item) => item.id === events.at(-1).itemId))
})

test('processQueue emits monotonic percentages (15 -> 40 -> 70 -> 90 -> 100) and itemId for instagram route', async () => {
  const events = []
  const job = await enqueueShare('https://www.instagram.com/reel/DA123456789/', { autoProcess: false })
  assert.equal(job.route, 'instagram')

  await processQueue({ onProgress: (ev) => events.push(ev) })

  const percents = events.map((e) => e.percent).filter((p) => typeof p === 'number')
  for (let i = 1; i < percents.length; i++) {
    assert.ok(percents[i] >= percents[i - 1], `non-monotonic percent ${percents[i]} < ${percents[i - 1]}`)
  }
  assert.deepEqual([...new Set(percents)], [15, 40, 70, 90, 100])
  assert.equal(events.at(-1).state, 'completed')
  assert.equal(events.at(-1).itemId, job.id)

  const saved = loadSavedItems()
  assert.ok(saved.some((item) => item.id === events.at(-1).itemId))
})

test('processQueue emits failed state with error and clears activeProgressListener after completion', async () => {
  setCustomHttpHandler(
    createOfflineHttpHandler({
      onRequest: async ({ url }) => {
        if (url.includes('api.anthropic.com')) {
          return { status: 401, data: { error: { message: 'invalid_x_api_key' } } }
        }
        return null
      },
    })
  )

  const events = []
  await enqueueShare('https://example.com/fail-auth', { autoProcess: false })
  await processQueue({ onProgress: (ev) => events.push(ev) })

  const last = events.at(-1)
  assert.equal(last.state, 'failed')
  assert.equal(last.error, 'Re-scan QR on your PC')

  // Subsequent run without onProgress must not invoke previous listener
  const countAfterFailure = events.length
  setCustomHttpHandler(createOfflineHttpHandler())
  await enqueueShare('https://example.com/after-clear', { autoProcess: false })
  await processQueue()
  assert.equal(events.length, countAfterFailure)
})

test('setExternalProcessingGuard skips guarded jobs in processQueue', async () => {
  const job = await enqueueShare('https://example.com/guarded-job', { autoProcess: false })
  setExternalProcessingGuard((j) => j.id === job.id)

  const events = []
  await processQueue({ onProgress: (ev) => events.push(ev) })
  assert.equal(events.length, 0)
  assert.equal(job.state, 'queued')

  setExternalProcessingGuard(null)
  await processQueue({ onProgress: (ev) => events.push(ev) })
  assert.equal(events.at(-1).state, 'completed')
  assert.equal(events.at(-1).percent, 100)
})

test('subscribeQueue continues notifying subscribers while onProgress fires', async () => {
  const snapshots = []
  const unsub = subscribeQueue((jobs) => snapshots.push(jobs))
  const events = []

  await enqueueShare('https://example.com/sub-test', { autoProcess: false })
  await processQueue({ onProgress: (ev) => events.push(ev) })
  unsub()

  assert.ok(snapshots.length >= 2)
  assert.equal(events.at(-1).state, 'completed')
})

test('concurrent processQueue() without onProgress does not clobber processQueue({ onProgress }) listener', async () => {
  let releaseLlm
  const llmGate = new Promise((resolve) => {
    releaseLlm = resolve
  })

  setCustomHttpHandler(
    createOfflineHttpHandler({
      onRequest: async ({ url }) => {
        if (url.includes('api.anthropic.com')) {
          await llmGate
          return {
            status: 200,
            data: {
              content: [{ type: 'text', text: JSON.stringify({ title: 'Concurrent', summary: 'Done' }) }],
            },
          }
        }
        return null
      },
    })
  )

  await enqueueShare('https://example.com/concurrent-1', { autoProcess: false })
  await enqueueShare('https://example.com/concurrent-2', { autoProcess: false })

  const eventsA = []
  const eventsB = []

  // Start background processQueue() without onProgress, then overlap with processQueue({ onProgress })
  const runNoListener = processQueue()
  const runWithListenerA = processQueue({ onProgress: (ev) => eventsA.push(ev) })
  const runWithListenerB = processQueue({ onProgress: (ev) => eventsB.push(ev) })

  releaseLlm()
  await Promise.all([runNoListener, runWithListenerA, runWithListenerB])

  const completedA = eventsA.filter((e) => e.state === 'completed')
  const completedB = eventsB.filter((e) => e.state === 'completed')
  assert.equal(completedA.length, 2)
  assert.equal(completedB.length, 2)
  assert.ok(completedA.every((e) => e.percent === 100 && e.itemId))

  // Also verify direct processJob(job, onProgress) does not clobber unrelated runs
  const directEvents = []
  const job3 = await enqueueShare('https://example.com/direct-listener', { autoProcess: false })
  const ok = await processJob(job3, (ev) => directEvents.push(ev))
  assert.equal(ok, true)
  assert.equal(directEvents.at(-1).state, 'completed')
  assert.equal(directEvents.at(-1).percent, 100)
})

test('summary route persists fallback local item on 429, network error, and missing LLM key while emitting failed', async () => {
  // 1. 429 rate limit
  setCustomHttpHandler(
    createOfflineHttpHandler({
      onRequest: async ({ url }) => {
        if (url.includes('api.anthropic.com')) {
          return {
            status: 429,
            headers: { 'retry-after': '15' },
            data: { error: { message: 'rate limited' } },
          }
        }
        return null
      },
    })
  )

  const events429 = []
  const job429 = await enqueueShare('https://example.com/summary-429', { autoProcess: false })
  await processQueue({ onProgress: (ev) => events429.push(ev) })

  assert.equal(events429.at(-1).state, 'failed')
  assert.ok(events429.at(-1).error)
  assert.ok(job429.itemId)
  assert.ok(loadSavedItems().some((it) => it.id === job429.itemId && it.url === 'https://example.com/summary-429'))

  // 2. Network error during LLM call
  clearQueue()
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)
  setCustomHttpHandler(
    createOfflineHttpHandler({
      onRequest: async ({ url }) => {
        if (url.includes('api.anthropic.com')) {
          throw new Error('ECONNREFUSED offline')
        }
        return null
      },
    })
  )

  const eventsNet = []
  const jobNet = await enqueueShare('https://example.com/summary-net-err', { autoProcess: false })
  await processQueue({ onProgress: (ev) => eventsNet.push(ev) })

  assert.equal(eventsNet.at(-1).state, 'failed')
  assert.ok(eventsNet.at(-1).error.includes('ECONNREFUSED'))
  assert.ok(loadSavedItems().some((it) => it.id === jobNet.itemId && it.url === 'https://example.com/summary-net-err'))

  // 3. Missing LLM key
  clearQueue()
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)
  setCustomHttpHandler(createOfflineHttpHandler())

  const eventsNoKey = []
  const jobNoKey = await enqueueShare('Buy sparkling water', { autoProcess: false })
  await processQueue({
    bundleResolver: async () => ({
      device_id: 'test_worker_no_llm',
      llm: {},
      composio: TEST_BUNDLE.composio,
      drive: TEST_BUNDLE.drive,
      prompts: TEST_BUNDLE.prompts,
    }),
    onProgress: (ev) => eventsNoKey.push(ev),
  })

  assert.equal(eventsNoKey.at(-1).state, 'failed')
  assert.ok(eventsNoKey.at(-1).error)
  assert.ok(loadSavedItems().some((it) => it.id === jobNoKey.itemId && it.notes === 'Buy sparkling water'))
})

test('instagram and inbox routes persist local item on 429 / missing LLM key', async () => {
  // Missing LLM key on instagram
  const igEvents = []
  const igJob = await enqueueShare('https://www.instagram.com/reel/NOKEY12345/', { autoProcess: false })
  await processQueue({
    bundleResolver: async () => ({
      device_id: 'test_worker_no_llm',
      llm: {},
      composio: TEST_BUNDLE.composio,
      drive: TEST_BUNDLE.drive,
      prompts: TEST_BUNDLE.prompts,
    }),
    onProgress: (ev) => igEvents.push(ev),
  })

  assert.equal(igEvents.at(-1).state, 'completed')
  assert.ok(loadSavedItems().some((it) => it.id === igJob.id))

  // 429 rate limit during LLM enrichment on inbox route
  clearQueue()
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)
  await saveBundle(TEST_BUNDLE)
  setCustomHttpHandler(
    createOfflineHttpHandler({
      onRequest: async ({ url }) => {
        if (url.includes('api.anthropic.com')) {
          return {
            status: 429,
            headers: { 'retry-after': '10' },
            data: { error: { message: 'rate limited' } },
          }
        }
        return null
      },
    })
  )

  const inboxEvents = []
  const inboxJob = await enqueueShare('https://x.com/alice/status/429999', { autoProcess: false })
  await processQueue({ onProgress: (ev) => inboxEvents.push(ev) })

  assert.equal(inboxEvents.at(-1).state, 'completed')
  assert.equal(inboxEvents.at(-1).percent, 100)
  assert.equal(inboxEvents.at(-1).itemId, inboxJob.itemId)
  assert.ok(inboxJob.itemId)
  assert.ok(loadSavedItems().some((it) => it.id === inboxJob.itemId))
})

test('startShareWorker drains rapid back-to-back shares sequentially and calls completeJob + onQueueDrained', async () => {
  const queue = [
    [{ text: 'First quick note', title: '', url: '' }],
    [{ text: 'Second quick note', title: '', url: '' }],
  ]
  const progressCalls = []
  const completedCalls = []
  let drainedCount = 0

  const bridge = {
    consumePendingShares: () => JSON.stringify(queue.shift() || []),
    updateProgress: (jobId, pct, stage, title) => {
      progressCalls.push({ jobId, pct, stage, title })
      if (completedCalls.length === 0 && queue.length === 1) {
        globalThis.window.__drainPendingShares?.()
      }
    },
    completeJob: (jobId, itemId, title) => completedCalls.push({ jobId, itemId, title }),
    failJob: () => assert.fail('unexpected failJob'),
    onQueueDrained: () => { drainedCount += 1 },
  }

  await startShareWorker({ bridge })
  assert.equal(globalThis.window.__AMETHYST_SHARE_WORKER, true)
  assert.equal(completedCalls.length, 2)
  assert.ok(progressCalls.length >= 2)
  assert.equal(drainedCount, 1)
})

test('startShareWorker ignores empty and whitespace shares safely and invokes onQueueDrained', async () => {
  const progressCalls = []
  const completedCalls = []
  const failedCalls = []
  let drainedCount = 0

  const bridge = {
    consumePendingShares: () =>
      JSON.stringify([
        null,
        {},
        { text: '   \n\t  ', title: '  ', url: '' },
        { text: '', subject: '   ', url: '   ' },
      ]),
    updateProgress: (jobId, pct, stage, title) => progressCalls.push({ jobId, pct, stage, title }),
    completeJob: (jobId, itemId, title) => completedCalls.push({ jobId, itemId, title }),
    failJob: (jobId, errorMsg) => failedCalls.push({ jobId, errorMsg }),
    onQueueDrained: () => { drainedCount += 1 },
  }

  await startShareWorker({ bridge })
  assert.equal(progressCalls.length, 0)
  assert.equal(completedCalls.length, 0)
  assert.equal(failedCalls.length, 0)
  assert.equal(drainedCount, 1)
})

test('startShareWorker forwards failed job events to bridge.failJob and invokes onQueueDrained', async () => {
  setCustomHttpHandler(
    createOfflineHttpHandler({
      onRequest: async ({ url }) => {
        if (url.includes('api.anthropic.com')) {
          return { status: 401, data: { error: { message: 'invalid_x_api_key' } } }
        }
        return null
      },
    })
  )

  const progressCalls = []
  const failedCalls = []
  let drainedCount = 0

  const bridge = {
    consumePendingShares: () =>
      JSON.stringify([{ text: 'https://example.com/worker-auth-fail', title: 'Fail Test', url: '' }]),
    updateProgress: (jobId, pct, stage, title) => progressCalls.push({ jobId, pct, stage, title }),
    completeJob: () => assert.fail('unexpected completeJob'),
    failJob: (jobId, errorMsg) => failedCalls.push({ jobId, errorMsg }),
    onQueueDrained: () => { drainedCount += 1 },
  }

  await startShareWorker({ bridge })
  assert.ok(progressCalls.length >= 1)
  assert.equal(failedCalls.length, 1)
  assert.equal(failedCalls[0].errorMsg, 'Re-scan QR on your PC')
  assert.equal(drainedCount, 1)
})

test('drainPendingShares invokes onQueueDrained on invalid JSON and top-level bridge errors', async () => {
  let drainedOnInvalid = 0
  await drainPendingShares({
    bridge: {
      consumePendingShares: () => '{not-valid-json',
      onQueueDrained: () => { drainedOnInvalid += 1 },
    },
  })
  assert.equal(drainedOnInvalid, 1)

  let drainedOnThrow = 0
  await assert.rejects(
    () =>
      drainPendingShares({
        bridge: {
          consumePendingShares: () => {
            throw new Error('Bridge disconnected')
          },
          onQueueDrained: () => { drainedOnThrow += 1 },
        },
      }),
    /Bridge disconnected/
  )
  assert.equal(drainedOnThrow, 1)
})

test('requestTabSwitch preserves openItemId and checkOpenItemTarget clears native openItemId', async () => {
  requestTabSwitch('library', { openItemId: 'item-42' })
  const pending = consumePendingTab()
  assert.equal(pending.tab, 'library')
  assert.equal(pending.options.openItemId, 'item-42')

  let cleared = false
  const dispatched = []
  const prevWindow = globalThis.window
  try {
    globalThis.window = {
      ...prevWindow,
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          ShareTarget: {
            getOpenItemId: async () => ({ itemId: 'item-99' }),
            clearOpenItemId: async () => { cleared = true },
          },
        },
      },
      dispatchEvent: (ev) => dispatched.push(ev),
    }

    await checkOpenItemTarget()
    assert.equal(cleared, true)
    const consumed = consumePendingTab()
    assert.equal(consumed.tab, 'library')
    assert.equal(consumed.options.openItemId, 'item-99')
    assert.ok(dispatched.some((ev) => ev.type === 'amethyst:switch_tab' && ev.detail?.options?.openItemId === 'item-99'))
  } finally {
    globalThis.window = prevWindow
    consumePendingTab()
  }
})

test('checkOpenItemTarget ignores empty itemId without clearing or switching tabs', async () => {
  let cleared = false
  const dispatched = []
  const prevWindow = globalThis.window
  try {
    globalThis.window = {
      ...prevWindow,
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          ShareTarget: {
            getOpenItemId: async () => ({}),
            clearOpenItemId: async () => { cleared = true },
          },
        },
      },
      dispatchEvent: (ev) => dispatched.push(ev),
    }

    const res = await checkOpenItemTarget()
    assert.equal(res, null)
    assert.equal(cleared, false)
    assert.equal(consumePendingTab(), null)
    assert.equal(dispatched.length, 0)
  } finally {
    globalThis.window = prevWindow
    consumePendingTab()
  }
})

test('requestNotificationPermissionIfNeeded calls ShareTarget.ensureNotificationPermission once per session', async () => {
  let callCount = 0
  const prevWindow = globalThis.window
  try {
    globalThis.window = {
      ...prevWindow,
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          ShareTarget: {
            ensureNotificationPermission: async () => {
              callCount += 1
              return { granted: true }
            },
          },
        },
      },
    }

    const first = await requestNotificationPermissionIfNeeded()
    const second = await requestNotificationPermissionIfNeeded()
    assert.deepEqual(first, { granted: true })
    assert.equal(second, null)
    assert.equal(callCount, 1)
  } finally {
    globalThis.window = prevWindow
  }
})

test('initShareTarget handles openItemRequested and appStateChange active resume', async () => {
  const listeners = new Map()
  const appListeners = new Map()
  const dispatched = []
  let cleared = false
  let pendingOpenId = ''
  const prevWindow = globalThis.window
  try {
    globalThis.window = {
      ...prevWindow,
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          ShareTarget: {
            getSharedItem: async () => ({}),
            getOpenItemId: async () => (pendingOpenId ? { itemId: pendingOpenId } : {}),
            clearOpenItemId: async () => {
              cleared = true
              pendingOpenId = ''
            },
            addListener: (eventName, cb) => {
              listeners.set(eventName, cb)
              return { remove: async () => {} }
            },
          },
          App: {
            addListener: (eventName, cb) => {
              appListeners.set(eventName, cb)
              return { remove: async () => {} }
            },
          },
        },
      },
      dispatchEvent: (ev) => dispatched.push(ev),
    }

    initShareTarget()
    assert.ok(listeners.has('openItemRequested'))
    assert.ok(appListeners.has('appStateChange'))

    await listeners.get('openItemRequested')({ itemId: 'bg-item-77' })
    assert.equal(cleared, true)
    let consumed = consumePendingTab()
    assert.equal(consumed.tab, 'library')
    assert.equal(consumed.options.openItemId, 'bg-item-77')

    cleared = false
    pendingOpenId = 'bg-item-88'
    appListeners.get('appStateChange')({ isActive: true })
    await new Promise((r) => setTimeout(r, 15))
    assert.equal(cleared, true)
    consumed = consumePendingTab()
    assert.equal(consumed.options.openItemId, 'bg-item-88')
    assert.ok(dispatched.some((ev) => ev.type === 'amethyst:library:refresh'))
  } finally {
    globalThis.window = prevWindow
    consumePendingTab()
  }
})

test('reconcileHydratedLibraryItems upgrades processing items with backend_id + ready and prevents duplicates', () => {
  const base = [
    {
      id: 'local_1',
      url: 'https://example.com/article-one',
      title: 'https://example.com/article-one',
      status: 'processing',
      is_optimistic: true,
      local_only: true,
      created_at: '2026-12-06T10:00:00Z',
    },
    {
      id: 42,
      url: 'https://example.com/backend-item/',
      title: 'Old Cached Title',
      summary: '',
      status: 'ready',
      local_only: false,
      created_at: '2026-12-05T10:00:00Z',
    },
    {
      id: 99,
      url: 'https://example.com/url-dedupe/',
      title: 'URL Matched Item',
      summary: '',
      status: 'processing',
      is_optimistic: true,
      created_at: '2026-12-04T10:00:00Z',
    },
  ]

  const mappedSaved = [
    {
      id: 'local_1',
      backend_id: 101,
      url: 'https://example.com/article-one',
      title: 'Article One Ready',
      summary: 'AI summary for article one.',
      status: 'ready',
      is_optimistic: false,
      local_only: false,
      created_at: '2026-12-06T10:00:00Z',
    },
    {
      id: 'local_42_alias',
      backend_id: 42,
      url: 'https://example.com/backend-item/',
      title: 'Old Cached Title',
      summary: 'Enriched in background worker.',
      status: 'ready',
      is_optimistic: false,
      local_only: false,
      created_at: '2026-12-05T10:00:00Z',
    },
    {
      id: 'local_url_alias',
      url: 'https://example.com/url-dedupe',
      title: 'URL Matched Ready',
      summary: 'Ready via URL match.',
      status: 'ready',
      is_optimistic: false,
      local_only: false,
      created_at: '2026-12-04T10:00:00Z',
    },
    {
      id: 'brand_new_bg',
      backend_id: 202,
      url: 'https://example.com/brand-new',
      title: 'Brand New Background Save',
      summary: 'Saved while app was closed.',
      status: 'ready',
      is_optimistic: false,
      local_only: false,
      created_at: '2026-12-06T11:00:00Z',
    },
  ]

  const reconciled = reconcileHydratedLibraryItems(mappedSaved, base)
  assert.equal(reconciled.length, 4)

  const item1 = reconciled.find((i) => i.id === 'local_1')
  assert.equal(item1.status, 'ready')
  assert.equal(item1.is_optimistic, false)
  assert.equal(item1.backend_id, 101)
  assert.equal(item1.title, 'Article One Ready')
  assert.equal(item1.summary, 'AI summary for article one.')

  const item42 = reconciled.find((i) => i.id === 42)
  assert.ok(item42)
  assert.equal(item42.summary, 'Enriched in background worker.')
  assert.equal(reconciled.filter((i) => String(i.url).includes('backend-item')).length, 1)

  const item99 = reconciled.find((i) => i.id === 99)
  assert.ok(item99)
  assert.equal(item99.status, 'ready')
  assert.equal(item99.summary, 'Ready via URL match.')
  assert.equal(reconciled.filter((i) => String(i.url).includes('url-dedupe')).length, 1)

  assert.equal(reconciled[0].id, 'brand_new_bg')
})

test('resolveLibraryItemById prefers ready IndexedDB record over stale processing localStorage match', async () => {
  const resolved = await resolveLibraryItemById('bg-item-55', {
    loadSavedItems: () => [
      {
        id: 'bg-item-55',
        url: 'https://example.com/deep-open',
        title: 'https://example.com/deep-open',
        status: 'processing',
        is_optimistic: true,
      },
    ],
    readStorageArray: () => [],
    loadSavedItemsFromDb: async () => [
      {
        id: 'bg-item-55',
        backend_id: 555,
        url: 'https://example.com/deep-open',
        title: 'Finished Deep-Open Article',
        summary: 'Fresh summary from IndexedDB.',
        status: 'ready',
        is_optimistic: false,
      },
    ],
    loadCachedLibraryFromDb: async () => [],
  })

  assert.ok(resolved)
  assert.equal(resolved.id, 'bg-item-55')
  assert.equal(resolved.status, 'ready')
  assert.equal(resolved.backend_id, 555)
  assert.equal(resolved.title, 'Finished Deep-Open Article')
  assert.equal(resolved.summary, 'Fresh summary from IndexedDB.')
})

test('startShareWorker waits for initCapturePipeline and flushes IDB writes before onQueueDrained()', async () => {
  const events = []
  let releaseInit
  const initGate = new Promise((resolve) => {
    releaseInit = resolve
  })
  let releasePersist
  const persistGate = new Promise((resolve) => {
    releasePersist = resolve
  })

  const idbRows = [
    {
      id: 'existing-idb-1',
      url: 'https://example.com/existing-idb',
      title: 'Existing IDB Item',
      status: 'ready',
    },
  ]

  _setDbPersistenceForTest({
    load: async () => {
      events.push('db:load:start')
      await initGate
      events.push('db:load:done')
      return [...idbRows]
    },
    persist: async (items) => {
      events.push('db:persist:start')
      await persistGate
      idbRows.length = 0
      idbRows.push(...items)
      events.push('db:persist:done')
      return true
    },
  })

  const bridge = {
    consumePendingShares: () => {
      events.push('bridge:consume')
      return JSON.stringify([{ text: 'Quick worker note after init', title: 'Init Order Note', url: '' }])
    },
    updateProgress: () => {},
    completeJob: () => {
      events.push('bridge:completeJob')
    },
    failJob: () => assert.fail('unexpected failJob'),
    onQueueDrained: () => {
      events.push('bridge:onQueueDrained')
    },
  }

  const workerPromise = startShareWorker({ bridge })
  // Simulate an early Android onPageFinished trigger while initCapturePipeline is still loading IDB
  const earlyDrainPromise = globalThis.window.__drainPendingShares()

  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(events, ['db:load:start'])

  releaseInit()
  // Wait until persist starts
  for (let i = 0; i < 40 && !events.includes('db:persist:start'); i++) {
    await new Promise((r) => setTimeout(r, 5))
  }
  assert.ok(events.includes('db:persist:start'))
  assert.equal(events.includes('bridge:onQueueDrained'), false)

  releasePersist()
  await Promise.all([workerPromise, earlyDrainPromise])

  const loadDoneIdx = events.indexOf('db:load:done')
  const consumeIdx = events.indexOf('bridge:consume')
  const persistDoneIdx = events.indexOf('db:persist:done')
  const drainedIdx = events.indexOf('bridge:onQueueDrained')
  assert.ok(loadDoneIdx >= 0 && consumeIdx > loadDoneIdx, 'consumePendingShares must wait for initCapturePipeline')
  assert.ok(persistDoneIdx >= 0 && drainedIdx > persistDoneIdx, 'onQueueDrained must wait for IDB persistence flush')
  assert.ok(idbRows.some((it) => it.id === 'existing-idb-1'), 'existing IDB items must be preserved')
  assert.ok(idbRows.some((it) => it.title === 'Init Order Note'), 'newly saved item must be flushed to IDB')
})

test('startShareWorker processes multi-item [A, B] batch in FIFO order A -> B', async () => {
  const completedTitles = []
  let consumedOnce = false
  const bridge = {
    consumePendingShares: () => {
      if (consumedOnce) return '[]'
      consumedOnce = true
      return JSON.stringify([
        { text: 'Note A payload', title: 'Batch Item A', url: '' },
        { text: 'Note B payload', title: 'Batch Item B', url: '' },
      ])
    },
    updateProgress: () => {},
    completeJob: (_jobId, _itemId, title) => {
      completedTitles.push(title)
    },
    failJob: () => assert.fail('unexpected failJob'),
    onQueueDrained: () => {},
  }

  await startShareWorker({ bridge })
  assert.deepEqual(completedTitles, ['Batch Item A', 'Batch Item B'])
})

test('capturePipeline refreshSavedItemsFromDb merges background-saved IDB items without wiping', async () => {
  const dbBacking = [
    { id: 'item-a', title: 'Item A Local', status: 'processing', is_optimistic: true },
  ]
  _setDbPersistenceForTest({
    load: async () => [...dbBacking],
    persist: async (items) => {
      dbBacking.length = 0
      dbBacking.push(...items)
      return true
    },
  })

  await initCapturePipeline()
  assert.equal(loadSavedItems().length, 1)

  // Simulate ShareSaveService writing item-b and upgrading item-a in IDB while MainActivity was paused
  const refreshed = await refreshSavedItemsFromDb({
    loadFromDb: async () => [
      { id: 'item-a', title: 'Item A Ready', summary: 'Done', status: 'ready', is_optimistic: false },
      { id: 'item-b', title: 'Item B Background', status: 'ready', is_optimistic: false },
    ],
  })

  assert.equal(refreshed.length, 2)
  assert.equal(loadSavedItems().find((i) => i.id === 'item-a')?.status, 'ready')
  assert.ok(loadSavedItems().some((i) => i.id === 'item-b'))

  // Subsequent save in MainActivity must keep item-b
  persistSavedItems([{ id: 'item-c', title: 'Item C New', status: 'ready' }, ...loadSavedItems()])
  assert.equal(loadSavedItems().length, 3)
  assert.ok(loadSavedItems().some((i) => i.id === 'item-b'))
})

test('shareQueue reloadShareQueue, enqueueShare itemId reset, withPcSyncTimeout, and worker guard behave safely', async () => {
  // 1. enqueueShare re-enqueue resets itemId to null
  const firstJob = await enqueueShare('https://example.com/reenqueue-reset', { autoProcess: false })
  firstJob.state = 'failed'
  firstJob.itemId = 'stale-item-id'
  firstJob.error = 'temporary error'
  const reEnqueued = await enqueueShare('https://example.com/reenqueue-reset', { autoProcess: false })
  assert.equal(reEnqueued.state, 'queued')
  assert.equal(reEnqueued.itemId, null)

  // 2. reloadShareQueue reloads persisted state into memory
  clearAllShareJobs()
  const persistedJob = {
    id: 'bg-persisted-1',
    rawText: 'Background note',
    text: 'Background note',
    route: 'note',
    kind: 'note',
    state: 'queued',
    attempts: 0,
    nextRetryAt: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  safeStorage.setItem(SHARE_QUEUE_STORAGE_KEY, JSON.stringify([persistedJob]))
  const reloaded = reloadShareQueue()
  assert.equal(reloaded.length, 1)
  assert.equal(getShareJobs()[0].id, 'bg-persisted-1')

  // 3. withPcSyncTimeout only times out when window.__AMETHYST_SHARE_WORKER is true
  delete globalThis.window.__AMETHYST_SHARE_WORKER
  const fastNoWorker = await withPcSyncTimeout(Promise.resolve('ok-no-worker'), 10)
  assert.equal(fastNoWorker, 'ok-no-worker')

  globalThis.window.__AMETHYST_SHARE_WORKER = true
  const fastWorker = await withPcSyncTimeout(Promise.resolve('ok-worker'), 50)
  assert.equal(fastWorker, 'ok-worker')
  await assert.rejects(
    () => withPcSyncTimeout(new Promise(() => {}), 15),
    /timed out/i
  )
  delete globalThis.window.__AMETHYST_SHARE_WORKER

  // 4. processQueue & initShareTarget respect ShareTarget.isWorkerRunning
  const prevWindow = globalThis.window
  const appListeners = new Map()
  let workerRunning = true
  try {
    globalThis.window = {
      ...prevWindow,
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          ShareTarget: {
            getSharedItem: async () => ({}),
            getOpenItemId: async () => ({}),
            addListener: () => ({ remove: async () => {} }),
            isWorkerRunning: async () => ({ running: workerRunning }),
          },
          App: {
            addListener: (eventName, cb) => {
              appListeners.set(eventName, cb)
              return { remove: async () => {} }
            },
          },
        },
      },
      dispatchEvent: () => {},
    }

    initShareTarget()
    const guardedEvents = []
    await processQueue({ onProgress: (ev) => guardedEvents.push(ev) })
    assert.equal(guardedEvents.length, 0)
    assert.equal(getShareJobs()[0].state, 'queued')

    workerRunning = false
    appListeners.get('appStateChange')({ isActive: true })
    await new Promise((r) => setTimeout(r, 25))
    assert.equal(getShareJobs()[0].state, 'completed')
  } finally {
    globalThis.window = prevWindow
  }
})

test('reconcileHydratedLibraryItems preserves non-empty notes/caption and pending is_optimistic', () => {
  const base = [
    {
      id: 'item-notes',
      url: 'https://example.com/notes-item',
      title: 'https://example.com/notes-item',
      notes: 'Important user note',
      caption: 'Original post caption',
      status: 'processing',
      is_optimistic: true,
      created_at: '2026-12-06T10:00:00Z',
    },
    {
      id: 'item-both-pending',
      url: 'https://example.com/both-pending',
      title: 'Pending item',
      status: 'processing',
      is_optimistic: true,
      created_at: '2026-12-06T09:00:00Z',
    },
  ]

  const incoming = [
    {
      id: 'item-notes',
      backend_id: 701,
      url: 'https://example.com/notes-item',
      title: 'Resolved Title',
      summary: 'Resolved summary.',
      notes: '',
      caption: '',
      status: 'ready',
      is_optimistic: false,
      created_at: '2026-12-06T10:00:00Z',
    },
    {
      id: 'item-both-pending',
      url: 'https://example.com/both-pending',
      title: 'Pending item',
      status: 'queued',
      is_optimistic: undefined,
      created_at: '2026-12-06T09:00:00Z',
    },
  ]

  const reconciled = reconcileHydratedLibraryItems(incoming, base)
  const notesItem = reconciled.find((i) => i.id === 'item-notes')
  assert.equal(notesItem.status, 'ready')
  assert.equal(notesItem.notes, 'Important user note')
  assert.equal(notesItem.caption, 'Original post caption')

  const bothPending = reconciled.find((i) => i.id === 'item-both-pending')
  assert.equal(bothPending.is_optimistic, true)
})
