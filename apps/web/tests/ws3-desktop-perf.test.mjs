import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const memory = new Map()
const mockStorage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => { memory.set(k, String(v)) },
  removeItem: (k) => { memory.delete(k) },
  clear: () => { memory.clear() },
}
globalThis.localStorage = mockStorage
globalThis.window = {
  localStorage: mockStorage,
  location: { origin: 'http://127.0.0.1:8000', protocol: 'http:', host: '127.0.0.1:8000' },
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
}

let mockStats = { enqueues: 0, polls: 0, seq: 0, lastOp: '' }
const originalFetch = globalThis.fetch

function installPhoneClientMockFetch({ delayMs = 15 } = {}) {
  mockStats = { enqueues: 0, polls: 0, seq: 0, lastOp: '' }
  globalThis.fetch = async (url, init) => {
    const u = String(url)
    if (u.includes('/api/ping')) {
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
    }
    if (u.includes('/api/phone/commands') && init?.method === 'POST') {
      mockStats.enqueues += 1
      const body = init?.body ? JSON.parse(init.body) : {}
      mockStats.lastOp = body.op || ''
      const id = `cmd-${++mockStats.seq}`
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
      return new Response(JSON.stringify({ command: { id, state: 'pending', op: body.op } }), {
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.includes('/api/phone/commands/')) {
      mockStats.polls += 1
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
      const result = mockStats.lastOp === 'control.get'
        ? { volumePercent: 55, brightness: 120 }
        : { items: [{ id: 'c1', name: 'Alice', number: '555-0101', date: Date.now(), duration: 42 }] }
      return new Response(JSON.stringify({ command: { id: 'cmd', state: 'done', result } }), {
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('{}', { headers: { 'content-type': 'application/json' } })
  }
}

installPhoneClientMockFetch({ delayMs: 0 })

const {
  clearPhoneCommandCache,
  getCachedPhoneCommand,
  getPhoneClientCacheStats,
  invalidatePhoneCache,
  runNativePhoneCommand,
  subscribePhoneEvents,
} = await import('../src/views/phoneHubClient.js')

globalThis.fetch = originalFetch

function findChromiumExecutable() {
  const cacheRoot = join(homedir(), '.cache', 'ms-playwright')
  if (!existsSync(cacheRoot)) return ''
  const dirs = readdirSync(cacheRoot)
    .filter((d) => d.startsWith('chromium_headless_shell-') || d.startsWith('chromium-'))
    .sort()
    .reverse()
  for (const dir of dirs) {
    const shellBin = join(cacheRoot, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
    if (existsSync(shellBin)) return shellBin
    const chromeBin = join(cacheRoot, dir, 'chrome-linux64', 'chrome')
    if (existsSync(chromeBin)) return chromeBin
  }
  return ''
}

test('phoneHubClient coalesces concurrent reads, caches warm reads, and invalidates on mutations', async () => {
  clearPhoneCommandCache()
  installPhoneClientMockFetch({ delayMs: 15 })

  try {
    // 1. In-flight coalescing: 5 identical concurrent calls -> 1 enqueue (vs 5 BEFORE)
    const t0 = performance.now()
    const concResults = await Promise.all([
      runNativePhoneCommand('dev-1', 'calls.recents', { limit: 50 }),
      runNativePhoneCommand('dev-1', 'calls.recents', { limit: 50 }),
      runNativePhoneCommand('dev-1', 'calls.recents', { limit: 50 }),
      runNativePhoneCommand('dev-1', 'calls.recents', { limit: 50 }),
      runNativePhoneCommand('dev-1', 'calls.recents', { limit: 50 }),
    ])
    const concMs = performance.now() - t0
    const concEnqueues = mockStats.enqueues
    assert.equal(concEnqueues, 1, `Expected 1 coalesced enqueue, got ${concEnqueues}`)
    assert.equal(concResults.length, 5)
    assert.equal(concResults[0].items[0].name, 'Alice')

    // 2. Warm TTL cache hit: 5 sequential calls -> 0 enqueues (vs 5 BEFORE)
    mockStats.enqueues = 0
    const t1 = performance.now()
    for (let i = 0; i < 5; i++) {
      const r = await runNativePhoneCommand('dev-1', 'calls.recents', { limit: 50 })
      assert.equal(r.items[0].name, 'Alice')
    }
    const warmMs = performance.now() - t1
    const warmEnqueues = mockStats.enqueues
    assert.equal(warmEnqueues, 0, `Expected 0 enqueues on warm cache, got ${warmEnqueues}`)
    assert.ok(warmMs < 15, `Expected warm reads <15ms, got ${warmMs.toFixed(2)}ms`)

    const cached = getCachedPhoneCommand('dev-1', 'calls.recents', { limit: 50 })
    assert.ok(cached && cached.stale === false && cached.data.items.length === 1)

    // 3. Mutation auto-invalidation: control.set invalidates control.get
    mockStats.enqueues = 0
    await runNativePhoneCommand('dev-1', 'control.get', {})
    assert.equal(mockStats.enqueues, 1)
    await runNativePhoneCommand('dev-1', 'control.get', {})
    assert.equal(mockStats.enqueues, 1, 'control.get should hit cache before mutation')

    await runNativePhoneCommand('dev-1', 'control.set', { name: 'volume', value: 70 })
    assert.equal(getCachedPhoneCommand('dev-1', 'control.get', {}), null, 'control.set must invalidate control.get')
    await runNativePhoneCommand('dev-1', 'control.get', {})
    assert.equal(mockStats.enqueues, 3, 'control.get must re-fetch after control.set invalidation')

    // 4. Explicit prefix invalidation scopes to device & op prefix
    await runNativePhoneCommand('dev-2', 'calls.recents', { limit: 50 })
    invalidatePhoneCache('dev-1', 'calls.')
    assert.equal(getCachedPhoneCommand('dev-1', 'calls.recents', { limit: 50 }), null)
    assert.ok(getCachedPhoneCommand('dev-2', 'calls.recents', { limit: 50 }) !== null)
    assert.ok(getPhoneClientCacheStats().inFlightCount === 0)

    console.log(
      `[WS3 Client Benchmark] concurrent_5x_enqueues=${concEnqueues} (${concMs.toFixed(2)}ms) | `
      + `warm_5x_enqueues=${warmEnqueues} (${warmMs.toFixed(3)}ms)`,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('subscribePhoneEvents reports SSE connection status transitions', () => {
  const listeners = new Map()
  let closed = false
  class MockEventSource {
    static OPEN = 1
    constructor(url) {
      this.url = url
      this.readyState = 1
    }
    addEventListener(type, fn) { listeners.set(type, fn) }
    close() { closed = true }
  }
  const prevES = globalThis.EventSource
  globalThis.EventSource = MockEventSource
  const statuses = []
  try {
    const unsub = subscribePhoneEvents('dev-1', {
      onStatus: (s) => statuses.push(s.connected),
    })
    listeners.get('open')?.()
    listeners.get('error')?.()
    MockEventSource.OPEN = 2
    listeners.get('error')?.()
    unsub()
    assert.equal(closed, true)
    assert.deepEqual(statuses, [true, true, false, false])
  } finally {
    globalThis.EventSource = prevES
  }
})

test('AppIconBadge batching (48/batch, concurrency 3) & partial-failure retry vs 20-sequential baseline', async () => {
  const executablePath = findChromiumExecutable()
  const { chromium } = await import('playwright-core')
  const { createServer } = await import('vite')

  const vite = await createServer({
    root: new URL('..', import.meta.url).pathname,
    server: { port: 0, strictPort: false, watch: { ignored: ['**/*'] } },
    logLevel: 'silent',
  })
  await vite.listen()
  const addr = vite.httpServer.address()
  const baseUrl = `http://127.0.0.1:${addr.port}`
  const browser = await chromium.launch({ executablePath: executablePath || undefined, headless: true })

  try {
    const page = await browser.newPage()
    await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
      const mod = await import('/src/views/phonehub/AppIconBadge.jsx')
      mod.resetPhoneAppIconState()
      const packages = Array.from({ length: 200 }, (_, i) => `com.example.app${String(i).padStart(3, '0')}`)

      // Simulate 25ms per bridge roundtrip and 2 omitted packages on the first attempt
      let callCount = 0
      let inFlight = 0
      let maxInFlight = 0
      let omittedOnce = false
      const omittedTargets = new Set(['com.example.app003', 'com.example.app017'])

      const t0 = performance.now()
      const firstRun = await mod.fetchMissingAppIcons('dev-1', packages, {
        fetcher: async (_id, batch) => {
          callCount += 1
          inFlight += 1
          if (inFlight > maxInFlight) maxInFlight = inFlight
          await new Promise((r) => setTimeout(r, 25))
          inFlight -= 1
          const icons = {}
          for (const pkg of batch) {
            if (!omittedOnce && omittedTargets.has(pkg)) continue
            icons[pkg] = `data:image/png;base64,${btoa(pkg)}`
          }
          if (batch.some((p) => omittedTargets.has(p))) omittedOnce = true
          return { icons }
        },
      })
      const afterMs = performance.now() - t0

      // Immediately after first run, omitted packages must be in cooldown (not permanently blackholed!)
      const retryImmediately = mod.getRetryableMissingPackages('dev-1', packages, Date.now())
      const retryAfterCooldown = mod.getRetryableMissingPackages('dev-1', packages, Date.now() + 20000)

      // Retry after cooldown recovers the 2 omitted packages
      const secondRun = await mod.fetchMissingAppIcons('dev-1', packages, {
        now: () => Date.now() + 20000,
        fetcher: async (_id, batch) => {
          const icons = {}
          for (const pkg of batch) icons[pkg] = `data:image/png;base64,${btoa(pkg)}`
          return { icons }
        },
      })
      const finalMissing = mod.getRetryableMissingPackages('dev-1', packages, Date.now() + 60000)

      return {
        batchSize: mod.ICON_BATCH_SIZE,
        concurrency: mod.ICON_CONCURRENCY,
        callCount,
        maxInFlight,
        afterMs,
        firstRun,
        retryImmediately,
        retryAfterCooldown,
        secondRun,
        finalMissing,
      }
    })

    assert.equal(result.batchSize, 48)
    assert.equal(result.concurrency, 3)
    assert.equal(result.callCount, 5, '200 packages at batch=48 must require 5 batches (vs 10 at batch=20)')
    assert.ok(result.maxInFlight >= 2 && result.maxInFlight <= 3, `Expected bounded concurrency 2-3, got ${result.maxInFlight}`)
    assert.equal(result.firstRun.resolved, 198)
    assert.equal(result.firstRun.omitted, 2)
    assert.equal(result.retryImmediately.length, 0, 'Cooldown prevents tight retry loop immediately')
    assert.deepEqual(result.retryAfterCooldown, ['com.example.app003', 'com.example.app017'])
    assert.equal(result.secondRun.resolved, 2)
    assert.equal(result.finalMissing.length, 0)
    // With 25ms RTT: 10 sequential batches = >=250ms; 5 batches @ 3 concurrent = ~50ms
    assert.ok(result.afterMs < 150, `Expected batched concurrent icon load <150ms, got ${result.afterMs.toFixed(1)}ms`)

    console.log(
      `[WS3 AppIcons Benchmark] 200 pkgs: batches=${result.callCount} (vs 10 before), `
      + `maxConcurrency=${result.maxInFlight} (vs 1 before), elapsed=${result.afterMs.toFixed(1)}ms (vs >=250ms seq), `
      + `partialRetryRecovered=${result.secondRun.resolved}/2`,
    )
  } finally {
    await browser.close()
    vite.httpServer?.closeAllConnections?.()
    await vite.close()
  }
})

test('PhoneHub SSE eliminates idle polling, skips eager Home thumbnails, caches Calls warm switch, and unlocks permissions live', async () => {
  const executablePath = findChromiumExecutable()
  const { chromium } = await import('playwright-core')
  const { createServer } = await import('vite')

  const sseClients = new Set()
  const reqCounts = {
    devices: 0,
    controlGet: 0,
    photosThumbnail: 0,
    callsRecents: 0,
    contactsList: 0,
  }
  let cmdSeq = 0
  const commands = new Map()
  let currentPerms = {
    phone: true,
    callLog: false,
    contacts: false,
    sms: false,
    notificationAccess: false,
    media: false,
  }

  const deviceRow = {
    id: 'dev-1',
    name: 'Pixel Test',
    role: 'control',
    online: true,
    permissions: { phone: true },
  }

  const apiServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const path = url.pathname

    if (path === '/api/phone/events/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      const snap = {
        devices: { 'dev-1': { online: true, permissions: currentPerms } },
        device: { online: true, permissions: currentPerms },
      }
      res.write(`event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`)
      sseClients.add(res)
      req.on('close', () => sseClients.delete(res))
      return
    }

    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      const json = (obj, code = 200) => {
        res.writeHead(code, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(obj))
      }

      if (path === '/api/ping') return json({ ok: true })
      if (path === '/api/health') return json({ ok: true, version: '1.0.0' })
      if (path === '/api/settings') return json({})
      if (path === '/api/devices') {
        reqCounts.devices += 1
        return json({ devices: [deviceRow] })
      }
      if (path === '/api/phone/state') {
        return json({ devices: { 'dev-1': { online: true, last_seen: Date.now() / 1000, permissions: currentPerms } } })
      }
      if (path === '/api/phone/sound') return json({ enabled: true, volume: 100 })
      if (path === '/api/nectarlink/status') return json({ available: false })
      if (path === '/api/remote/status') return json({ host: { hostname: 'test-pc' } })
      if (path === '/api/remote/media') return json({ title: 'Nothing playing', players: [] })
      if (path === '/api/remote/clipboard') return json({ text: '' })
      if (path === '/api/remote/audit') return json({ audit: [] })
      if (path === '/api/remote/files' || path === '/api/phone/files') return json({ files: [] })
      if (path === '/api/remote/shared') return json({ files: [], notes: [] })

      if (path === '/api/phone/commands' && req.method === 'POST') {
        const parsed = body ? JSON.parse(body) : {}
        const op = parsed.op || ''
        if (op === 'control.get') reqCounts.controlGet += 1
        if (op === 'photos.thumbnail') reqCounts.photosThumbnail += 1
        if (op === 'calls.recents') reqCounts.callsRecents += 1
        if (op === 'contacts.list') reqCounts.contactsList += 1

        let result = {}
        if (op === 'status.get') result = { battery: { level: 88, charging: false }, permissions: currentPerms }
        else if (op === 'control.get') result = { volumePercent: 60, brightness: 128, ringerMode: 'ring' }
        else if (op === 'notifications.list') result = { items: [] }
        else if (op === 'clipboard.get') result = { text: '' }
        else if (op === 'photos.list') result = { items: Array.from({ length: 6 }, (_, i) => ({ id: `ph-${i}`, name: `IMG_${i}.jpg`, kind: 'image' })) }
        else if (op === 'calls.recents') {
          result = currentPerms.callLog
            ? { items: [{ id: 'call-1', name: 'Ada Lovelace', number: '+15551234567', date: Date.now(), duration: 95, direction: 'incoming' }] }
            : { items: [] }
        } else if (op === 'contacts.list') {
          result = currentPerms.contacts
            ? { items: [{ id: 'ct-1', name: 'Ada Lovelace', number: '+15551234567' }] }
            : { items: [] }
        }

        const id = `c-${++cmdSeq}`
        commands.set(id, { id, state: 'done', result })
        return json({ command: { id, state: 'done', result } })
      }

      if (path.startsWith('/api/phone/commands/')) {
        const id = path.split('/').pop()
        return json({ command: commands.get(id) || { id, state: 'done', result: {} } })
      }

      return json({})
    })
  })

  await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve))
  const apiPort = apiServer.address().port

  const vite = await createServer({
    root: new URL('..', import.meta.url).pathname,
    plugins: [
      {
        name: 'ws3-phonehub-harness',
        configureServer(server) {
          server.middlewares.use('/__ws3_phonehub_harness.html', async (req, res, next) => {
            try {
              const rawHtml = `<!doctype html>
<html>
  <head><meta charset="utf-8" /></head>
  <body>
    <div id="root" style="height:100vh;display:flex;flex-direction:column;"></div>
    <script type="module">
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import '/src/index.css'
      import PhoneHub from '/src/views/PhoneHub.jsx'
      createRoot(document.getElementById('root')).render(React.createElement(PhoneHub))
    </script>
  </body>
</html>`
              const html = await server.transformIndexHtml(req.originalUrl || '/__ws3_phonehub_harness.html', rawHtml)
              res.statusCode = 200
              res.setHeader('Content-Type', 'text/html')
              res.end(html)
            } catch (err) {
              next(err)
            }
          })
        },
      },
    ],
    server: {
      port: 0,
      strictPort: false,
      watch: { ignored: ['**/*'] },
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${apiPort}`,
          changeOrigin: true,
          ws: false,
        },
      },
    },
    logLevel: 'silent',
  })
  await vite.listen()
  const viteUrl = `http://127.0.0.1:${vite.httpServer.address().port}`
  const browser = await chromium.launch({ executablePath: executablePath || undefined, headless: true })

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err?.message || String(err)))
    await page.route('**/api/remote/ws*', (route) => route.abort())
    await page.goto(`${viteUrl}/__ws3_phonehub_harness.html`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('text=Pixel Test', { timeout: 10000 })
    assert.deepEqual(pageErrors, [])
    // Let initial hydration finish
    await page.waitForTimeout(400)

    const initialThumbCalls = reqCounts.photosThumbnail
    assert.equal(initialThumbCalls, 0, `Expected 0 eager photos.thumbnail calls on Home, got ${initialThumbCalls}`)

    // Snapshot request counts, then sit idle on Home for 5.5 seconds (> old 4.5s/5s intervals) with SSE active
    const devicesBeforeIdle = reqCounts.devices
    const controlBeforeIdle = reqCounts.controlGet
    await page.waitForTimeout(5500)
    const idleDevicePolls = reqCounts.devices - devicesBeforeIdle
    const idleControlPolls = reqCounts.controlGet - controlBeforeIdle
    assert.equal(idleDevicePolls, 0, `Expected 0 idle devices() polls when SSE active, got ${idleDevicePolls}`)
    assert.equal(idleControlPolls, 0, `Expected 0 idle control.get polls when SSE active, got ${idleControlPolls}`)

    // Navigate to Calls tab (permissions initially missing)
    await page.locator('button.phx-ttab', { hasText: 'Calls' }).click({ timeout: 5000 })
    await page.waitForSelector('text=Call log permission is off', { timeout: 5000 })
    const callsBeforePerm = reqCounts.callsRecents

    // Grant callLog + contacts via live SSE `permissions` event (no restart!)
    currentPerms = { ...currentPerms, callLog: true, contacts: true }
    const permFrame = `event: sync\ndata: ${JSON.stringify({ kind: 'permissions', device_id: 'dev-1', payload: currentPerms })}\n\n`
    for (const client of sseClients) client.write(permFrame)

    await page.waitForSelector('text=Ada Lovelace', { timeout: 5000 })
    assert.ok(reqCounts.callsRecents > callsBeforePerm, 'Expected Calls section to auto-re-query on live permission grant')

    // Warm tab switch benchmark: Calls -> Home -> Calls should use SWR cache (0 extra calls.recents)
    const callsBeforeSwitch = reqCounts.callsRecents
    await page.locator('button.phx-ttab', { hasText: 'Home' }).click({ timeout: 5000 })
    await page.waitForSelector('text=Recent photos', { timeout: 5000 })
    const tWarm0 = performance.now()
    await page.locator('button.phx-ttab', { hasText: 'Calls' }).click({ timeout: 5000 })
    await page.waitForSelector('text=Ada Lovelace', { timeout: 2000 })
    const warmSwitchMs = performance.now() - tWarm0
    const extraCallsOnWarmSwitch = reqCounts.callsRecents - callsBeforeSwitch
    assert.equal(extraCallsOnWarmSwitch, 0, `Expected 0 calls.recents fetches on warm switch, got ${extraCallsOnWarmSwitch}`)

    console.log(
      `[WS3 PhoneHub Benchmark] eager_home_thumbs=${initialThumbCalls} (vs 6 before) | `
      + `idle_5.5s_device_polls=${idleDevicePolls} | idle_5.5s_control_polls=${idleControlPolls} | `
      + `calls_warm_switch=${warmSwitchMs.toFixed(1)}ms (extra_fetches=${extraCallsOnWarmSwitch})`,
    )
  } finally {
    await browser.close()
    for (const c of sseClients) c.end()
    apiServer.closeAllConnections?.()
    apiServer.close()
    vite.httpServer?.closeAllConnections?.()
    await vite.close()
  }
})

test('PhoneHub source contracts preserve phonehub-perf.css import and exclude legacy 4.5s/5s polling', () => {
  const hubSrc = readFileSync(new URL('../src/views/PhoneHub.jsx', import.meta.url), 'utf8')
  const perfCss = readFileSync(new URL('../src/views/phonehub/phonehub-perf.css', import.meta.url), 'utf8')
  assert.ok(hubSrc.includes("import './phonehub/phonehub-perf.css'"))
  assert.ok(hubSrc.includes("kind === 'device_permissions'"))
  assert.ok(!hubSrc.includes('4500 : 5000'))
  assert.ok(perfCss.includes('@media (prefers-reduced-motion: reduce)'))
})
