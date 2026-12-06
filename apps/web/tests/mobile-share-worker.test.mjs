import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  enqueueShare,
  processQueue,
  clearQueue,
  clearAllShareJobs,
  subscribeQueue,
  setExternalProcessingGuard,
  stopShareQueue,
} from '../src/mobile/shareQueue.js'
import { setCustomHttpHandler, clearCustomHttpHandler } from '../src/mobile/nativeHttp.js'
import { saveBundle, clearBundle } from '../src/mobile/bundle.js'
import { loadSavedItems, SAVED_ITEMS_STORAGE_KEY } from '../src/mobile/capturePipeline.js'
import { safeStorage } from '../src/lib/storage.js'

const hadWindow = typeof globalThis.window !== 'undefined'
const prevWindow = hadWindow ? globalThis.window : undefined

if (!hadWindow) {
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
  ;(clearQueue || clearAllShareJobs)()
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)
  setExternalProcessingGuard?.(null)
  await saveBundle(TEST_BUNDLE)
  setCustomHttpHandler(createOfflineHttpHandler())
})

after(async () => {
  stopShareQueue()
  setExternalProcessingGuard?.(null)
  ;(clearQueue || clearAllShareJobs)()
  clearCustomHttpHandler()
  await clearBundle()
  safeStorage.clear()

  if (!hadWindow) {
    delete globalThis.window
    delete globalThis.localStorage
  } else {
    globalThis.window = prevWindow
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
