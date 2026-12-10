import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { httpGet, httpPost, setCustomHttpHandler } from '../src/mobile/nativeHttp.js'
import { getSecureKey } from '../src/mobile/secureStorage.js'
import { getBundle, BUNDLE_KEY, clearBundle } from '../src/mobile/bundle.js'
import { _setSecureStoreForTest } from '../src/lib/credentials.js'
import { encryptPayload } from '../src/lib/cryptoStorage.js'

let hadWindow = false
let previousWindow

beforeEach(() => {
  setCustomHttpHandler(null)
  hadWindow = 'window' in globalThis
  previousWindow = globalThis.window
})

afterEach(() => {
  setCustomHttpHandler(null)
  if (hadWindow) {
    globalThis.window = previousWindow
  } else {
    delete globalThis.window
  }
})

test('httpGet delegates to window.AmethystWorkerBridge.httpRequest and resolves response', async () => {
  const calls = []
  globalThis.window = {
    AmethystWorkerBridge: {
      httpRequest(requestId, reqJson) {
        const req = JSON.parse(reqJson)
        calls.push({ requestId, req })
        queueMicrotask(() => {
          globalThis.window.__onWorkerHttpResult(
            requestId,
            JSON.stringify({
              status: 200,
              data: { ok: true, method: req.method },
              headers: { 'content-type': 'application/json' },
              url: 'https://example.com/final',
            })
          )
        })
      },
    },
  }

  const res = await httpGet({
    url: 'https://example.com/items',
    headers: { Accept: 'application/json' },
    timeout: 12000,
    retryOnNetworkError: false,
  })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].req.method, 'GET')
  assert.equal(calls[0].req.url, 'https://example.com/items')
  assert.deepEqual(calls[0].req.headers, { Accept: 'application/json' })
  assert.equal(calls[0].req.timeout, 12000)
  assert.equal(res.status, 200)
  assert.deepEqual(res.data, { ok: true, method: 'GET' })
  assert.deepEqual(res.headers, { 'content-type': 'application/json' })
  assert.equal(res.url, 'https://example.com/final')
})

test('httpPost delegates to window.AmethystWorkerBridge.httpRequest with JSON content type', async () => {
  const calls = []
  globalThis.window = {
    AmethystWorkerBridge: {
      httpRequest(requestId, reqJson) {
        const req = JSON.parse(reqJson)
        calls.push({ requestId, req })
        queueMicrotask(() => {
          globalThis.window.__onWorkerHttpResult(
            requestId,
            JSON.stringify({
              status: 201,
              data: { created: true },
              headers: { 'x-id': '42' },
              url: req.url,
            })
          )
        })
      },
    },
  }

  const res = await httpPost({
    url: 'https://example.com/api',
    headers: { Authorization: 'Bearer tok' },
    data: { hello: 'world' },
    timeout: 15000,
  })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].req.method, 'POST')
  assert.equal(calls[0].req.url, 'https://example.com/api')
  assert.deepEqual(calls[0].req.headers, {
    'Content-Type': 'application/json',
    Authorization: 'Bearer tok',
  })
  assert.deepEqual(calls[0].req.data, { hello: 'world' })
  assert.equal(calls[0].req.timeout, 15000)
  assert.equal(res.status, 201)
  assert.deepEqual(res.data, { created: true })
  assert.deepEqual(res.headers, { 'x-id': '42' })
  assert.equal(res.url, 'https://example.com/api')
})

test('worker HTTP request rejects when __onWorkerHttpResult receives { error }', async () => {
  globalThis.window = {
    AmethystWorkerBridge: {
      httpRequest(requestId) {
        queueMicrotask(() => {
          globalThis.window.__onWorkerHttpResult(
            requestId,
            JSON.stringify({ error: 'Network unreachable' })
          )
        })
      },
    },
  }

  await assert.rejects(
    () => httpGet({ url: 'https://example.com/fail', retryOnNetworkError: false }),
    /Network unreachable/
  )
})

test('worker HTTP request cleans up and rejects after timeout + 2000ms grace window', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let capturedRequestId = null

  globalThis.window = {
    AmethystWorkerBridge: {
      httpRequest(requestId) {
        capturedRequestId = requestId
      },
    },
  }

  const promise = httpPost({
    url: 'https://example.com/slow',
    data: { a: 1 },
    timeout: 5000,
  })

  assert.ok(capturedRequestId)
  // Advancing 6999ms should not trigger timeout yet (5000 + 2000 = 7000ms)
  let settled = false
  promise.then(
    () => { settled = true },
    () => { settled = true }
  )
  t.mock.timers.tick(6999)
  await Promise.resolve()
  assert.equal(settled, false)

  // Advancing 1ms more completes the 7000ms timer and rejects
  t.mock.timers.tick(1)
  await assert.rejects(promise, /timed out/i)

  // Late result for timed-out requestId must be safely ignored
  assert.doesNotThrow(() => {
    globalThis.window.__onWorkerHttpResult(
      capturedRequestId,
      JSON.stringify({ status: 200, data: { late: true }, headers: {} })
    )
  })
})

test('customHttpHandler takes precedence over window.AmethystWorkerBridge', async () => {
  let bridgeCalled = false
  globalThis.window = {
    AmethystWorkerBridge: {
      httpRequest() {
        bridgeCalled = true
      },
    },
  }

  setCustomHttpHandler(async ({ method, url }) => ({
    status: 200,
    data: { via: 'custom', method, url },
    headers: {},
  }))

  const res = await httpPost({ url: 'https://example.com/custom', data: { x: 1 } })
  assert.equal(bridgeCalled, false)
  assert.deepEqual(res.data, { via: 'custom', method: 'POST', url: 'https://example.com/custom' })
})

test('getSecureKey uses window.AmethystWorkerBridge.getSecureKey (JSON & raw) and falls back to cryptoStorage', async () => {
  const store = new Map()
  const encryptedFallback = await encryptPayload('fallback-secret-value')
  store.set('FALLBACK_KEY', encryptedFallback)

  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
    AmethystWorkerBridge: {
      getSecureKey(key) {
        if (key === 'GEMINI_API_KEY') return JSON.stringify('AIza-test-key')
        if (key === 'RAW_TOKEN') return 'plain-raw-token'
        return ''
      },
    },
  }

  assert.equal(await getSecureKey('GEMINI_API_KEY'), 'AIza-test-key')
  assert.equal(await getSecureKey('RAW_TOKEN'), 'plain-raw-token')
  assert.equal(await getSecureKey('FALLBACK_KEY'), 'fallback-secret-value')
  assert.equal(await getSecureKey('MISSING_KEY'), '')
})

test('getBundle reads amethyst.v2.bundle via AmethystWorkerBridge.getSecureKey when Capacitor is absent', async () => {
  const store = new Map()
  const expectedBundle = {
    device_id: 'dev_worker_123',
    llm: { provider: 'google', model: 'gemini-2.5-flash', api_key: 'AIza-bundle-key' },
    prompts: { summary: 'Summarize.' },
  }

  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
    AmethystWorkerBridge: {
      getSecureKey(key) {
        if (key === BUNDLE_KEY) return JSON.stringify(expectedBundle)
        return ''
      },
    },
  }

  const bundle = await getBundle()
  assert.deepEqual(bundle, expectedBundle)

  globalThis.window.AmethystWorkerBridge.getSecureKey = () => ''
  await clearBundle()
  assert.equal(await getBundle(), null)

  // _setSecureStoreForTest must take precedence over window.AmethystWorkerBridge
  const overrideBundle = {
    device_id: 'dev_test_override',
    llm: { provider: 'openai', model: 'gpt-4o-mini', api_key: 'sk-override' },
    prompts: { summary: 'Summarize.' },
  }
  globalThis.window.AmethystWorkerBridge.getSecureKey = () => JSON.stringify(expectedBundle)
  _setSecureStoreForTest({
    get: async (k) => (k === BUNDLE_KEY ? overrideBundle : null),
    set: async () => {},
    remove: async () => {},
  })
  try {
    assert.deepEqual(await getBundle(), overrideBundle)
  } finally {
    _setSecureStoreForTest(null)
  }
})
