import { strict as assert } from 'node:assert'

let testCount = 0
let failCount = 0

async function test(name, fn) {
  testCount++
  try {
    await fn()
    console.log(`✔ ${name}`)
  } catch (err) {
    failCount++
    console.error(`✖ ${name}:`, err.message)
  }
}

// Global fetch mock helper
let originalFetch = globalThis.fetch

function mockFetch(handler) {
  globalThis.fetch = async (url, opts) => handler(url, opts)
}

function restoreFetch() {
  globalThis.fetch = originalFetch
}

const { TransportManager } = await import('../src/lib/sync/transportManager.js')

await test('probes LAN and sets path to direct when host responds 200', async () => {
  mockFetch(async (url) => {
    if (url.includes('/remote/status')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, host: 'my-pc' }) }
    }
    return { ok: false, status: 404 }
  })

  try {
    const tm = new TransportManager({
      getHostUrl: () => 'http://192.168.1.50:8000',
      getToken: () => 'token-123',
    })

    const path = await tm.probe()
    assert.equal(path, 'direct')
    assert.equal(tm.getState().path, 'direct')
    assert.equal(tm.getState().hostUrl, 'http://192.168.1.50:8000')
    assert.ok(tm.getState().latency >= 0)
  } finally {
    restoreFetch()
  }
})

await test('sets path to standalone when LAN probe fails but network is online', async () => {
  mockFetch(async (url) => {
    if (url.includes('/remote/status')) {
      throw new Error('Connection refused / timeout')
    }
    return { ok: false, status: 500 }
  })

  try {
    let notifiedState = null
    const tm = new TransportManager({
      getHostUrl: () => 'http://192.168.1.50:8000',
      getToken: () => 'token-123',
      isOnline: () => true,
      onStateChange: (state) => { notifiedState = state },
    })

    const path = await tm.probe()
    assert.equal(path, 'standalone')
    assert.equal(tm.getState().path, 'standalone')
    assert.equal(notifiedState?.path, 'standalone')
  } finally {
    restoreFetch()
  }
})

await test('sets path to offline when LAN probe fails and device is offline', async () => {
  mockFetch(async (url) => {
    if (url.includes('/remote/status')) {
      throw new Error('Network unreachable')
    }
    return { ok: false, status: 500 }
  })

  try {
    let notifiedState = null
    const tm = new TransportManager({
      getHostUrl: () => 'http://192.168.1.50:8000',
      getToken: () => 'token-123',
      isOnline: () => false,
      onStateChange: (state) => { notifiedState = state },
    })

    const path = await tm.probe()
    assert.equal(path, 'offline')
    assert.equal(tm.getState().path, 'offline')
    assert.equal(notifiedState?.path, 'offline')
  } finally {
    restoreFetch()
  }
})

await test('marks offline when no host available and offline, standalone when online', async () => {
  const tmOffline = new TransportManager({
    getHostUrl: () => '',
    getToken: () => '',
    isOnline: () => false,
  })
  assert.equal(await tmOffline.probe(), 'offline')

  const tmOnline = new TransportManager({
    getHostUrl: () => '',
    getToken: () => '',
    isOnline: () => true,
  })
  assert.equal(await tmOnline.probe(), 'standalone')
})

await test('request routes to hostUrl when direct and throws when standalone or offline', async () => {
  const calls = []
  mockFetch(async (url, opts) => {
    calls.push({ url, method: opts?.method || 'GET' })
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  })

  try {
    const tm = new TransportManager({
      getHostUrl: () => 'http://192.168.1.50:8000',
      getToken: () => 'token-abc',
    })

    tm.forcePath('direct')
    await tm.request('/remote/status')
    assert.equal(calls[calls.length - 1].url, 'http://192.168.1.50:8000/api/remote/status')

    tm.forcePath('standalone')
    await assert.rejects(async () => {
      await tm.request('/remote/power/sleep', { method: 'POST' })
    }, /PC host not reachable on LAN/)

    tm.forcePath('offline')
    await assert.rejects(async () => {
      await tm.request('/ops', { method: 'POST' })
    }, /No transport available/)
  } finally {
    restoreFetch()
  }
})

await test('races multiple candidate hosts in parallel and selects fastest reachable host', async () => {
  mockFetch(async (url) => {
    if (url.startsWith('http://192.168.1.99:8000')) {
      throw new Error('ECONNREFUSED')
    }
    if (url.startsWith('http://192.168.1.55:8000')) {
      await new Promise((r) => setTimeout(r, 40))
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }
    if (url.startsWith('http://10.0.0.12:8000')) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }
    return { ok: false, status: 404 }
  })

  try {
    const tm = new TransportManager({
      getHostUrl: () => 'http://192.168.1.99:8000',
      getHostUrls: () => ['http://192.168.1.55:8000', 'http://10.0.0.12:8000'],
      getToken: () => 'token-race',
    })

    const path = await tm.probe()
    assert.equal(path, 'direct')
    assert.equal(tm.getState().hostUrl, 'http://10.0.0.12:8000')
    assert.ok(tm.getState().latency >= 0)
  } finally {
    restoreFetch()
  }
})

await test('falls back to Amethyst Link QUIC tunnel when LAN candidates fail', async () => {
  const calls = []
  mockFetch(async (url) => {
    calls.push(url)
    if (url.startsWith('http://192.168.1.50:8000')) {
      throw new Error('ECONNREFUSED')
    }
    if (url.startsWith('http://127.0.0.1:49152/api/remote/status')) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }
    if (url.startsWith('http://127.0.0.1:49152/api/remote/media')) {
      return { ok: true, status: 200, json: async () => ({ volume: 50 }) }
    }
    return { ok: false, status: 404 }
  })

  try {
    const tm = new TransportManager({
      getHostUrl: () => 'http://192.168.1.50:8000',
      getTunnelUrl: () => 'http://127.0.0.1:49152',
      getTunnelStatus: () => ({ running: true, connected: true, path: 'direct', rttMs: 14 }),
      getToken: () => 'token-quic',
    })

    const path = await tm.probe()
    assert.equal(path, 'relayed')
    assert.equal(tm.getState().hostUrl, 'http://127.0.0.1:49152')
    assert.equal(tm.getState().tunnelPath, 'direct')
    assert.equal(tm.getState().latency, 14)

    await tm.request('/remote/media')
    assert.equal(calls[calls.length - 1], 'http://127.0.0.1:49152/api/remote/media')
  } finally {
    restoreFetch()
  }
})

await test('races tunnel against hanging LAN and preserves hostUrl mid-probe', async () => {
  mockFetch(async (url, opts) => {
    if (url.startsWith('http://192.168.1.50:8000')) {
      return await new Promise((_, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(new Error('Aborted')))
      })
    }
    if (url.startsWith('http://127.0.0.1:49152/api/remote/status')) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }
    return { ok: false, status: 404 }
  })

  try {
    const tm = new TransportManager({
      getHostUrl: () => 'http://192.168.1.50:8000',
      getTunnelUrl: () => 'http://127.0.0.1:49152',
      getTunnelStatus: () => ({ running: true, connected: true, path: 'direct', rttMs: 22 }),
      getToken: () => 'token-race-quic',
    })

    const t0 = Date.now()
    const path = await tm.probe()
    const firstElapsed = Date.now() - t0
    assert.equal(path, 'relayed')
    assert.equal(tm.getState().hostUrl, 'http://127.0.0.1:49152')
    assert.ok(firstElapsed < 500, `expected <500ms race failover, got ${firstElapsed}ms`)

    const bgProbe = tm.probe()
    assert.equal(tm.getState().hostUrl, 'http://127.0.0.1:49152')
    const secondPath = await bgProbe
    assert.equal(secondPath, 'relayed')
    assert.equal(tm.getState().hostUrl, 'http://127.0.0.1:49152')
  } finally {
    restoreFetch()
  }
})

if (failCount > 0) {
  process.exit(1)
} else {
  console.log(`\nAll ${testCount} transportManager tests passed!`)
}
