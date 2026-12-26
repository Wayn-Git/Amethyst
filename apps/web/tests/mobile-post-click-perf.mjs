// Browser regression test for mobile Library post-click freeze, choppy animations, and GPU layer bloat.
// Run against production dist: node tests/mobile-post-click-perf.mjs (from frontend/)
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, extname } from 'node:path'

const distDir = resolve('dist')
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}

const now = Date.now()
const items = Array.from({ length: 150 }, (_, i) => {
  const mod = i % 4
  const kind = mod === 0 ? 'instagram' : mod === 1 ? 'article' : mod === 2 ? 'video' : 'place'
  return {
    id: i + 1,
    kind,
    category: mod === 0 ? 'social' : mod === 3 ? 'places' : 'reading',
    source: mod === 0 ? 'Instagram' : mod === 1 ? 'Web' : mod === 2 ? 'YouTube' : 'Instagram',
    url: `https://www.instagram.com/reel/CxTest${i + 1}/`,
    title: `Saved Post #${i + 1}: Designing smooth mobile feeds`,
    summary: `Detailed AI summary for post #${i + 1}. `.repeat(4),
    caption: `Check out this post #${i + 1} #design #mobile`,
    author: `@creator_${(i % 8) + 1}`,
    tags: ['#design', '#mobile'],
    key_points: ['Takeaway one', 'Takeaway two'],
    entities: [{ type: 'product', name: `Item ${i + 1}`, url: `https://example.com/p/${i + 1}` }],
    resources: [{ title: 'Ref', url: `https://example.com/r/${i + 1}`, kind: 'link' }],
    thumbnail_url: `https://mock-cdn.invalid/thumb-${i + 1}.jpg`,
    created_at: new Date(now - i * 3600_000).toISOString(),
  }
})

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (url.pathname.startsWith('/api/')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (url.pathname === '/api/library') return res.end(JSON.stringify({ items }))
    if (url.pathname === '/api/library/resume') return res.end(JSON.stringify({ items: items.slice(0, 6) }))
    if (url.pathname === '/api/library/collections') return res.end(JSON.stringify({ collections: [] }))
    if (url.pathname.startsWith('/api/library/')) {
      const id = Number(url.pathname.split('/')[3])
      return res.end(JSON.stringify(items.find((x) => x.id === id) || items[0]))
    }
    if (url.pathname === '/api/health') return res.end(JSON.stringify({ status: 'ok', providers: [], capabilities: [] }))
    return res.end('{}')
  }
  try {
    const filePath = join(distDir, url.pathname === '/' ? 'index.html' : url.pathname)
    const body = await readFile(filePath)
    res.writeHead(200, { 'Content-Type': mime[extname(filePath)] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(await readFile(join(distDir, 'index.html')))
  }
})

await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const cache = join(process.env.HOME, '.cache/ms-playwright')
const candidates = (await readdir(cache)).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()
const executablePath =
  process.env.CHROMIUM_PATH ||
  candidates.map((n) => join(cache, n, 'chrome-linux64/chrome')).find(existsSync)

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
})

try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  })

  await context.addInitScript(({ seedItems, p }) => {
    localStorage.setItem('amethyst.onboarding_seen', '1')
    localStorage.setItem(
      'amethyst.sync.identity.v1',
      JSON.stringify({
        deviceId: 'perf-test-phone',
        token: 'tok_perf',
        hostUrl: `http://127.0.0.1:${p}`,
        name: 'Perf Phone',
        permissions: { library: true, agent: true, dashboard: true },
      }),
    )
    localStorage.setItem('amethyst.cached_library', JSON.stringify(seedItems))
  }, { seedItems: items, p: port })

  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  const cpuRate = Number(process.env.CPU_RATE || 1)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate })

  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'mock-cdn.invalid') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: tinyPng })
    }
    if (url.origin !== `http://127.0.0.1:${port}`) return route.abort()
    return route.continue()
  })

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' })
  await page.locator('button[aria-label="Library"]').click()
  const postHeading = page.getByRole('heading', { name: /Saved Post #1:/ }).first()
  await postHeading.waitFor({ timeout: 10000 })
  await page.waitForTimeout(700)

  // 1. Check list view GPU layer & backdrop-filter budget
  const listStats = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('*'))
    return {
      backdropNodes: all.filter((el) => {
        const s = getComputedStyle(el)
        return (s.backdropFilter && s.backdropFilter !== 'none') || (s.webkitBackdropFilter && s.webkitBackdropFilter !== 'none')
      }).length,
      willChangeNodes: all.filter((el) => getComputedStyle(el).willChange !== 'auto').length,
    }
  })

  // 2. Measure post click responsiveness, frame smoothness, and per-frame UpdateLayoutTree churn
  const traceChunks = []
  cdp.on('Tracing.dataCollected', (e) => traceChunks.push(...(e.value || [])))
  const traceDone = new Promise((res) => cdp.once('Tracing.tracingComplete', res))
  await cdp.send('Tracing.start', { categories: 'devtools.timeline' })

  await page.evaluate(() => {
    window.__perfDiag = { longTasks: [], frames: [], running: true }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__perfDiag.longTasks.push(Math.round(e.duration))
    }).observe({ entryTypes: ['longtask'] })
    let last = performance.now()
    function tick(n) {
      if (!window.__perfDiag.running) return
      window.__perfDiag.frames.push(Math.round((n - last) * 10) / 10)
      last = n
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  const t0 = Date.now()
  await postHeading.click()
  await page.locator('button[aria-label="Back"]').first().waitFor({ timeout: 5000 })
  const appearedMs = Date.now() - t0
  await page.waitForTimeout(800)

  await cdp.send('Tracing.end')
  await traceDone

  const clickStats = await page.evaluate(() => {
    window.__perfDiag.running = false
    const f = window.__perfDiag.frames
    const lt = window.__perfDiag.longTasks
    return {
      maxFrameMs: f.length ? Math.max(...f) : 0,
      avgFrameMs: f.length ? Math.round((f.reduce((a, b) => a + b, 0) / f.length) * 10) / 10 : 0,
      longTasks: lt,
      longTaskTotalMs: lt.reduce((a, b) => a + b, 0),
    }
  })

  const updateLayoutCount = traceChunks.filter((e) => e.ph === 'X' && e.name === 'UpdateLayoutTree' && e.dur > 1000).length
  const layerizeCount = traceChunks.filter((e) => e.ph === 'X' && e.name === 'Layerize' && e.dur > 1000).length

  // Navigate back and check Grid view batching + GPU layers
  await page.locator('button[aria-label="Back"]').first().click()
  await page.waitForTimeout(450)
  await page.locator('button[aria-label="Grid view"]').click()
  await page.waitForTimeout(500)

  const gridStats = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('*'))
    return {
      gridCards: document.querySelectorAll('.lib-grid-card').length,
      willChangeNodes: all.filter((el) => getComputedStyle(el).willChange !== 'auto').length,
    }
  })

  console.log(JSON.stringify({ listStats, appearedMs, clickStats, updateLayoutCount, layerizeCount, gridStats }, null, 2))

  assert.ok(listStats.backdropNodes <= 8, `Too many backdrop-filter layers in list view: ${listStats.backdropNodes}`)
  assert.ok(listStats.willChangeNodes <= 22, `Too many will-change GPU layers in list view: ${listStats.willChangeNodes}`)
  assert.ok(gridStats.gridCards <= 45, `Grid view is unbatched: rendered ${gridStats.gridCards} cards at once`)
  assert.ok(gridStats.willChangeNodes <= 22, `Too many will-change GPU layers in grid view: ${gridStats.willChangeNodes}`)
  assert.ok(appearedMs <= 300, `Post detail open too slow: ${appearedMs}ms`)
  assert.ok(clickStats.maxFrameMs <= 120, `Choppy animation frame on click: ${clickStats.maxFrameMs}ms`)
  assert.ok(clickStats.longTaskTotalMs <= 150, `Main thread blocked on click: ${clickStats.longTaskTotalMs}ms`)
  assert.ok(updateLayoutCount <= 6, `Per-frame UpdateLayoutTree thrash during slide: ${updateLayoutCount} times`)
  assert.ok(layerizeCount <= 6, `Per-frame Layerize thrash during slide: ${layerizeCount} times`)
} finally {
  await browser.close()
  server.close()
}
