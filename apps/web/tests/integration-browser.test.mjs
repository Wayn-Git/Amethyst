import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const DIST_DIR = join(__dirname, '..', 'dist')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII='
const TINY_PNG_BUF = Buffer.from(TINY_PNG_B64, 'base64')
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH
  }
  const cacheRoot = join(process.env.HOME || '', '.cache', 'ms-playwright')
  if (!existsSync(cacheRoot)) return null
  for (const dir of readdirSync(cacheRoot).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const exe = join(cacheRoot, dir, rel)
      if (existsSync(exe)) return exe
    }
  }
  return null
}

function startDistServer(distDir) {
  const sseClients = new Set()
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = decodeURIComponent(reqUrl.pathname)

    if (pathname === '/api/phone/events/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      const snap = JSON.stringify({
        devices: {
          'dev-1': {
            online: true,
            battery: { level: 88, charging: true },
            connectivity: { wifi: true, ssid: 'AmethystLab' },
            permissions: {
              media: true,
              mediaFull: true,
              mediaLimited: false,
              notificationAccess: true,
              callLog: true,
              contacts: true,
              sms: true,
              camera: true,
            },
          },
        },
        sound_prefs: { enabled: true, volume: 80 },
      })
      res.write(`event: snapshot\ndata: ${snap}\n\n`)
      if (reqUrl.searchParams.get('once') === 'true') {
        res.end()
        return
      }
      sseClients.add(res)
      req.on('close', () => sseClients.delete(res))
      return
    }

    const rel = normalize(pathname).replace(/^(\.\.[/\\])+/, '').replace(/^\/+/, '')
    let filePath = join(distDir, rel || 'index.html')
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      filePath = join(distDir, 'index.html')
    }
    const ext = extname(filePath).toLowerCase()
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' })
    res.end(readFileSync(filePath))
  })

  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => {
          for (const client of sseClients) {
            try { client.end() } catch {}
          }
          return new Promise((r) => server.close(() => r()))
        },
      })
    })
  })
}

function parseRgb(colorStr) {
  const s = String(colorStr || '').trim()
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const h = hex[1].length === 3
      ? hex[1].split('').map((c) => c + c).join('')
      : hex[1]
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    }
  }
  const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i)
  if (!m) return null
  return {
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: m[4] === undefined ? 1 : Number(m[4]),
  }
}

function isTransparentColor(colorStr) {
  if (!colorStr || colorStr === 'transparent') return true
  const rgb = parseRgb(colorStr)
  return Boolean(rgb && rgb.a === 0)
}

function boxesOverlap(a, b, tolerance = 1) {
  return !(
    a.right <= b.left + tolerance ||
    a.left >= b.right - tolerance ||
    a.bottom <= b.top + tolerance ||
    a.top >= b.bottom - tolerance
  )
}

function makeSamplePhotos() {
  const now = Date.now()
  const day = 86_400_000
  return [
    {
      id: 'p1',
      name: 'IMG_TODAY_1.jpg',
      size: 2100000,
      modified: now - 30 * 60_000,
      dateTaken: now - 30 * 60_000,
      bucket: 'Camera',
      folder: 'Camera',
      relativePath: 'DCIM/Camera/',
      kind: 'image',
      width: 4000,
      height: 3000,
      durationMs: 0,
      contentUri: 'content://media/external/images/media/1',
    },
    {
      id: 'p2',
      name: 'IMG_TODAY_2.jpg',
      size: 1850000,
      modified: now - 90 * 60_000,
      dateTaken: now - 90 * 60_000,
      bucket: 'Download',
      folder: 'Downloads',
      relativePath: 'Download/',
      kind: 'image',
      width: 1920,
      height: 1080,
      durationMs: 0,
      contentUri: 'content://media/external/images/media/2',
    },
    {
      id: 'p3',
      name: 'Screenshot_YEST.png',
      size: 720000,
      modified: now - day - 3600_000,
      dateTaken: now - day - 3600_000,
      bucket: 'Screenshots',
      folder: 'Screenshots',
      relativePath: 'Pictures/Screenshots/',
      kind: 'image',
      width: 1080,
      height: 2400,
      durationMs: 0,
      contentUri: 'content://media/external/images/media/3',
    },
    {
      id: 'p4',
      name: 'IMG_OLDER.jpg',
      size: 3200000,
      modified: now - 40 * day,
      dateTaken: now - 40 * day,
      bucket: 'Camera',
      folder: 'Camera',
      relativePath: 'DCIM/Camera/',
      kind: 'image',
      width: 4000,
      height: 3000,
      durationMs: 0,
      contentUri: 'content://media/external/images/media/4',
    },
  ]
}

async function installDesktopApiStubs(
  page,
  {
    emptyPhotos = false,
    notifications = [],
    initialTransfers = [],
    initialSharedFiles = [],
    initialPhoneSharedFiles = [],
    initialAdbState = null,
    onCommand,
  } = {},
) {
  const samplePhotos = makeSamplePhotos()
  const commands = new Map()
  const transferFiles = initialTransfers.map((f) => ({ ...f }))
  const sharedFiles = initialSharedFiles.map((f) => ({ ...f }))
  const phoneSharedFiles = initialPhoneSharedFiles.map((f) => ({ ...f }))
  const adbState = initialAdbState ? JSON.parse(JSON.stringify(initialAdbState)) : null
  let seq = 0

  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname

    if (path === '/api/health') {
      return route.fulfill({ json: { status: 'ok', providers: [], capabilities: [], mcp_servers: [], tools: 0, skills: 0 } })
    }
    if (path === '/api/control/stream' || path === '/api/phone/events/stream') {
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': ok\n\n' })
    }
    if (path === '/api/devices/pending') return route.fulfill({ json: { pending: [] } })
    if (path === '/api/devices') {
      return route.fulfill({
        json: {
          devices: [
            {
              id: 'dev-1',
              name: 'Pixel 9 Pro',
              role: 'control',
              online: true,
              channels: ['phone_ws'],
              permissions: { phone: true, files: true },
              last_seen_at: new Date().toISOString(),
            },
          ],
          app_url: url.origin,
          host_url: url.origin,
        },
      })
    }
    if (path === '/api/phone/state') {
      return route.fulfill({
        json: {
          device: {
            id: 'dev-1',
            online: true,
            battery: { level: 88, charging: true },
            connectivity: { wifi: true, ssid: 'AmethystLab' },
            controls: { volumePercent: 65, brightness: 180, dnd: false, ringerMode: 'ring' },
            permissions: {
              media: true,
              mediaFull: true,
              mediaLimited: false,
              notificationAccess: true,
              callLog: true,
              contacts: true,
              sms: true,
              camera: true,
            },
            notifications,
          },
          devices: {
            'dev-1': { online: true, last_seen: Date.now() / 1000 },
          },
          sound_prefs: { enabled: true, volume: 80 },
        },
      })
    }
    if (path === '/api/remote/status') {
      return route.fulfill({ json: { host: { hostname: 'AmethystHost', os: 'Linux' } } })
    }
    if (path === '/api/remote/media') {
      return route.fulfill({
        json: {
          supported: true,
          player_id: 'org.mpris.MediaPlayer2.spotify',
          app_name: 'Spotify',
          site_name: 'Spotify',
          site_icon_url: '/api/remote/applications/icon?name=spotify',
          artwork_url: '/api/remote/applications/icon?name=spotify',
          title: 'Midnight Telemetry',
          artist: 'Amethyst Ensemble',
          album: 'Production Build',
          status: 'Playing',
          duration: 245,
          position: 92,
          can_seek: true,
          volume: 70,
          muted: false,
          controls: { play: true, pause: true, next: true, previous: true },
          players: [
            {
              player_id: 'org.mpris.MediaPlayer2.spotify',
              app_name: 'Spotify',
              site_name: 'Spotify',
              site_icon_url: '/api/remote/applications/icon?name=spotify',
              artwork_url: '/api/remote/applications/icon?name=spotify',
              title: 'Midnight Telemetry',
              artist: 'Amethyst Ensemble',
              status: 'Playing',
              duration: 245,
              position: 92,
              can_seek: true,
              volume: 70,
              muted: false,
              controls: { play: true, pause: true, next: true, previous: true },
            },
          ],
        },
      })
    }
    if (path === '/api/remote/applications/icon') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG_BUF })
    }
    if (path === '/api/remote/clipboard') return route.fulfill({ json: { text: '' } })
    if (path === '/api/remote/audit') return route.fulfill({ json: { audit: [] } })
    if (path === '/api/remote/files' || path === '/api/phone/files') {
      return route.fulfill({ json: { files: transferFiles } })
    }
    if (path === '/api/remote/files/open') {
      return route.fulfill({ json: { ok: true, path: '/home/user/Downloads/Amethyst Transfers' } })
    }
    if (path === '/api/remote/shared/open') {
      return route.fulfill({ json: { ok: true, path: '/home/user/Amethyst Synced' } })
    }
    if (path.startsWith('/api/remote/files/thumbnail/') || path.startsWith('/api/remote/shared/thumbnail/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG_BUF })
    }
    if (path.startsWith('/api/remote/files/preview/') || path.startsWith('/api/remote/shared/preview/')) {
      const name = decodeURIComponent(path.split('/').pop() || '')
      const src = [...transferFiles, ...sharedFiles].find((f) => f.name === name) || { name, kind: 'doc', mime: 'text/plain', size: 18 }
      return route.fulfill({
        json: {
          name,
          size: src.size || 18,
          size_human: src.size_human || '18 B',
          modified: src.modified || Date.now() / 1000,
          kind: src.kind || 'doc',
          mime: src.mime || 'text/plain',
          ext: name.includes('.') ? name.split('.').pop() : '',
          hasThumb: Boolean(src.hasThumb),
          previewType: src.kind === 'image' ? 'image' : 'text',
          ...(src.kind === 'image' ? {} : { text: src.previewText || `Contents of ${name}`, truncated: false }),
        },
      })
    }
    if (path.startsWith('/api/remote/files/download/') || path.startsWith('/api/remote/shared/download/')) {
      const name = decodeURIComponent(path.split('/').pop() || '')
      if (/\.(png|jpg|jpeg|webp)$/i.test(name)) {
        return route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG_BUF })
      }
      return route.fulfill({ status: 200, contentType: 'text/plain', body: `Contents of ${name}` })
    }
    if (path.startsWith('/api/remote/files/') && path.endsWith('/to-shared') && req.method() === 'POST') {
      const raw = path.slice('/api/remote/files/'.length, -'/to-shared'.length)
      const name = decodeURIComponent(raw)
      const src = transferFiles.find((f) => f.name === name)
      if (!src) return route.fulfill({ status: 404, json: { detail: 'Transfer file not found' } })
      const copy = { ...src, path: `~/Amethyst Synced/${src.name}` }
      const idx = sharedFiles.findIndex((f) => f.name === copy.name)
      if (idx >= 0) sharedFiles[idx] = copy
      else sharedFiles.unshift(copy)
      return route.fulfill({ json: copy })
    }
    if (path === '/api/remote/shared') {
      return route.fulfill({
        json: {
          folder: {
            name: 'Synced folder',
            displayPath: '~/Amethyst Synced',
            pcPath: '~/Amethyst Synced',
            phonePath: 'Downloads/Amethyst',
          },
          files: sharedFiles,
          notes: [],
        },
      })
    }
    if (path === '/api/phone/notifications/prefs') {
      const payload = req.method() === 'POST' ? (req.postDataJSON() || {}) : {}
      return route.fulfill({
        json: {
          desktop_notifications: payload.desktop_notifications ?? true,
          phone_media_panel: payload.phone_media_panel ?? true,
          blocked_apps: payload.blocked_apps || [],
          silent_apps: payload.silent_apps || [],
          desktop_notifier_available: false,
        },
      })
    }
    if (path === '/api/nectarlink/status') return route.fulfill({ json: { available: false } })
    if (path === '/api/phone/adb/status') {
      return route.fulfill({
        json: adbState || {
          adbInstalled: true,
          scrcpyInstalled: true,
          ready: false,
          mode: 'needs_setup',
          usbSerial: null,
          wirelessSerial: null,
          unauthorizedSerial: null,
          devices: [],
          phoneIp: '192.168.1.42',
          mdnsPairing: [],
          mdnsConnect: [],
          pairSuggestion: { host: '192.168.1.42', port: null, source: 'phone' },
          phoneFlags: { developerOptions: true, wirelessDebug: false },
        },
      })
    }
    if (path === '/api/phone/adb/enable-wireless' && req.method() === 'POST') {
      if (adbState) {
        adbState.mode = 'ready_wireless'
        adbState.ready = true
        adbState.wirelessSerial = '192.168.1.42:5555'
      }
      return route.fulfill({
        json: { ok: true, serial: '192.168.1.42:5555', ip: '192.168.1.42', message: 'Wireless ADB connected (192.168.1.42:5555). You can unplug your USB cable now.' },
      })
    }
    if (path === '/api/phone/adb/open-settings' && req.method() === 'POST') {
      onCommand?.({ op: 'perm.ask', payload: { permission: 'wireless' } })
      return route.fulfill({ json: { ok: true, device_id: 'dev-1', command_id: 'cmd-adb-open' } })
    }
    if (path === '/api/phone/adb/pair' && req.method() === 'POST') {
      const payload = req.postDataJSON() || {}
      onCommand?.({ op: 'adb.pair', payload })
      if (adbState) {
        adbState.mode = 'ready_wireless'
        adbState.ready = true
        adbState.wirelessSerial = `${payload.host || '192.168.1.42'}:40111`
      }
      return route.fulfill({
        json: { ok: true, serial: `${payload.host || '192.168.1.42'}:40111`, pairedTarget: `${payload.host || '192.168.1.42'}:${payload.port || 37123}` },
      })
    }
    if (path === '/api/phone/commands' && req.method() === 'POST') {
      const body = req.postDataJSON()
      const id = `cmd-${++seq}`
      let result = {}
      if (body.op === 'photos.list') {
        if (emptyPhotos) {
          result = { items: [], albums: [], total: 0, filteredTotal: 0, offset: 0, hasMore: false, mediaFull: true, limited: false }
        } else {
          const items = Array.from({ length: 24 }, (_, idx) => {
            const base = samplePhotos[idx % samplePhotos.length]
            return {
              ...base,
              id: `photo-${idx + 1}`,
              name: `IMG_${idx + 1}.jpg`,
              modified: base.modified - idx * 60_000,
              dateTaken: base.dateTaken - idx * 60_000,
            }
          })
          result = {
            items,
            albums: [
              { name: 'Camera', count: 12 },
              { name: 'Downloads', bucket: 'Download', count: 6 },
              { name: 'Screenshots', count: 6 },
            ],
            total: items.length,
            filteredTotal: items.length,
            offset: 0,
            hasMore: false,
            mediaFull: true,
            limited: false,
          }
        }
      } else if (body.op === 'photos.thumbnail') {
        result = { dataUrl: TINY_PNG_DATA_URL }
      } else if (body.op === 'control.get') {
        result = { volumePercent: 65, brightness: 180, dnd: false, ringerMode: 'ring' }
      } else if (body.op === 'status.get') {
        result = { battery: { level: 88, charging: true }, connectivity: { wifi: true, ssid: 'AmethystLab' } }
      } else if (body.op === 'notifications.list') {
        result = { items: notifications }
      } else if (body.op === 'calls.recents') {
        result = { items: [] }
      } else if (body.op === 'contacts.list') {
        result = { items: [] }
      } else if (body.op === 'apps.list') {
        result = { items: [] }
      } else if (body.op === 'files.listLocal') {
        result = { folder: 'Downloads/Amethyst', items: phoneSharedFiles.map((f) => ({ ...f })) }
      } else if (body.op === 'files.pull') {
        const pullName = String(body.payload?.name || 'pulled.bin')
        const srcPc = [...sharedFiles, ...transferFiles].find((f) => f.name === pullName)
        const entry = {
          name: pullName,
          mime: body.payload?.mime || srcPc?.mime || 'application/octet-stream',
          size: Number(srcPc?.size ?? srcPc?.size_bytes ?? 32),
          modified: Date.now(),
          uri: `content://media/external/downloads/${encodeURIComponent(pullName)}`,
          relativePath: `Downloads/Amethyst/${pullName}`,
        }
        const idx = phoneSharedFiles.findIndex((f) => f.name.toLowerCase() === pullName.toLowerCase())
        if (idx >= 0) phoneSharedFiles[idx] = entry
        else phoneSharedFiles.unshift(entry)
        result = { ok: true, name: pullName, savedToPhone: true, size: entry.size }
      } else if (body.op === 'files.uploadShared') {
        const pushName = String(body.payload?.name || 'from-phone.bin')
        const srcPhone = phoneSharedFiles.find((f) => f.name === pushName)
        const entry = {
          name: pushName,
          kind: /\.(png|jpg|jpeg)$/i.test(pushName) ? 'image' : 'doc',
          hasThumb: /\.(png|jpg|jpeg)$/i.test(pushName),
          mime: srcPhone?.mime || 'image/png',
          size: Number(srcPhone?.size ?? 64),
          size_bytes: Number(srcPhone?.size ?? 64),
          size_human: `${Number(srcPhone?.size ?? 64)} B`,
          modified: Date.now() / 1000,
        }
        const idx = sharedFiles.findIndex((f) => f.name.toLowerCase() === pushName.toLowerCase())
        if (idx >= 0) sharedFiles[idx] = entry
        else sharedFiles.unshift(entry)
        result = { ok: true, name: pushName, syncedToPc: true, saved: entry }
      }
      onCommand?.(body)
      const cmd = { id, device_id: body.device_id, op: body.op, payload: body.payload, state: 'done', result }
      commands.set(id, cmd)
      return route.fulfill({ json: { command: cmd } })
    }
    if (path.startsWith('/api/phone/commands/')) {
      const id = path.split('/').pop()
      const cmd = commands.get(id) || { id, state: 'done', result: {} }
      return route.fulfill({ json: { command: cmd } })
    }
    if (['/conversations', '/confirmations', '/models', '/providers', '/journal', '/mcp/servers'].some((p) => path.endsWith(p))) {
      return route.fulfill({ json: [] })
    }
    return route.fulfill({ json: {} })
  })
}

async function installMobileInitScript(context, { nativeAndroid = false, lightTheme = true, photos = makeSamplePhotos() } = {}) {
  await context.addInitScript(
    ({ nativeAndroid: isNative, lightTheme: isLight, photosData, thumbDataUrl }) => {
      const identity = {
        deviceId: 'dev-1',
        token: 'tok-integration-1',
        hostUrl: window.location.origin,
        name: 'Amethyst Test PC',
        permissions: { phone: true, files: true, remote: true, camera: true, media: true },
      }
      localStorage.setItem('amethyst.sync.identity.v1', JSON.stringify(identity))
      localStorage.setItem('amethyst.pc_host', window.location.origin)
      localStorage.setItem('amethyst.onboarding_seen', '1')
      localStorage.setItem(
        'amethyst.mobile.phase5.v1',
        JSON.stringify({
          appearance: {
            theme: isLight ? 'light' : 'system',
            textSize: 'default',
            reducedMotion: 'off',
          },
        }),
      )
      localStorage.setItem(
        'amethyst.phase2.state.v1',
        JSON.stringify({
          pc: { name: 'Amethyst Test PC', connected: true },
          permissions: {
            camera: 'granted',
            microphone: 'granted',
            photos_videos: 'allowed',
            notifications: 'allowed',
          },
        }),
      )

      // Simulate desktop store.jsx stamping .dark onto <html>
      const applyDarkFlag = () => {
        if (isLight && document.documentElement) {
          document.documentElement.classList.add('dark')
          document.documentElement.dataset.theme = 'dark'
        }
      }
      if (document.documentElement) applyDarkFlag()
      else window.addEventListener('DOMContentLoaded', applyDarkFlag, { once: true })

      if (isNative) {
        window.androidBridge = {}
        window.AmethystWorkerBridge = {
          getSecureKey: (key) => localStorage.getItem(key),
        }
        const listeners = new Map()
        let cbCounter = 0

        const handleNativePhone = async (method, options = {}) => {
          if (method === 'getCapabilities') {
            return {
              native: true,
              notificationAccess: true,
              notificationListenerConnected: true,
              media: true,
              mediaFull: true,
              mediaLimited: false,
              camera: true,
              microphone: true,
              sms: true,
              contacts: true,
              callLog: true,
            }
          }
          if (method === 'getCameraCapabilities') {
            return { minZoom: 1, maxZoom: 4, supports4k: true, maxFps: 30 }
          }
          if (method === 'startNativeWebcam') {
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent('amethyst:webcamState', {
                  detail: { state: 'started', width: 1280, height: 720 },
                }),
              )
            }, 30)
            return { ok: true }
          }
          if (method === 'stopNativeWebcam' || method === 'updateNativeWebcam' || method === 'configure' || method === 'start' || method === 'stop') {
            return { ok: true }
          }
          if (method === 'execute') {
            const { op, payload = {} } = options
            if (op === 'photos.list') {
              const album = String(payload.album || '').trim().toLowerCase()
              const filtered = album
                ? photosData.filter(
                    (p) =>
                      String(p.folder || '').toLowerCase() === album ||
                      String(p.bucket || '').toLowerCase() === album ||
                      (album === 'downloads' && String(p.bucket || '').toLowerCase() === 'download'),
                  )
                : photosData
              const offset = Number(payload.offset || 0)
              const limit = Number(payload.limit || 120)
              const slice = filtered.slice(offset, offset + limit)
              return {
                items: slice,
                albums: [
                  { name: 'Camera', count: photosData.filter((p) => p.folder === 'Camera').length },
                  { name: 'Downloads', bucket: 'Download', count: photosData.filter((p) => p.folder === 'Downloads').length },
                  { name: 'Screenshots', count: photosData.filter((p) => p.folder === 'Screenshots').length },
                ],
                total: photosData.length,
                filteredTotal: filtered.length,
                offset,
                hasMore: offset + slice.length < filtered.length,
                limited: false,
                mediaFull: true,
              }
            }
            if (op === 'photos.thumbnail') {
              return { ok: true, dataUrl: thumbDataUrl }
            }
            if (op === 'perm.check') {
              return {
                media: true,
                mediaFull: true,
                mediaLimited: false,
                camera: true,
                microphone: true,
                notificationAccess: true,
              }
            }
            return { ok: true }
          }
          if (method === 'addListener') {
            const id = `cb-${++cbCounter}`
            listeners.set(id, options)
            return id
          }
          if (method === 'removeListener') {
            listeners.delete(options?.callbackId)
            return undefined
          }
          return {}
        }

        window.Capacitor = {
          PluginHeaders: [
            {
              name: 'NativePhone',
              methods: [
                { name: 'getCapabilities', rtype: 'promise' },
                { name: 'getCameraCapabilities', rtype: 'promise' },
                { name: 'startNativeWebcam', rtype: 'promise' },
                { name: 'updateNativeWebcam', rtype: 'promise' },
                { name: 'stopNativeWebcam', rtype: 'promise' },
                { name: 'configure', rtype: 'promise' },
                { name: 'start', rtype: 'promise' },
                { name: 'stop', rtype: 'promise' },
                { name: 'execute', rtype: 'promise' },
                { name: 'openPermission', rtype: 'promise' },
                { name: 'addListener', rtype: 'promise' },
                { name: 'removeListener', rtype: 'promise' },
              ],
            },
            {
              name: 'AmethystLink',
              methods: [
                { name: 'ensureTunnel', rtype: 'promise' },
                { name: 'status', rtype: 'promise' },
                { name: 'addListener', rtype: 'promise' },
                { name: 'removeListener', rtype: 'promise' },
              ],
            },
            {
              name: 'App',
              methods: [
                { name: 'getState', rtype: 'promise' },
                { name: 'getLaunchUrl', rtype: 'promise' },
                { name: 'getInfo', rtype: 'promise' },
                { name: 'addListener', rtype: 'promise' },
                { name: 'removeListener', rtype: 'promise' },
              ],
            },
            {
              name: 'Network',
              methods: [
                { name: 'getStatus', rtype: 'promise' },
                { name: 'addListener', rtype: 'promise' },
                { name: 'removeListener', rtype: 'promise' },
              ],
            },
            {
              name: 'Clipboard',
              methods: [
                { name: 'read', rtype: 'promise' },
                { name: 'write', rtype: 'promise' },
              ],
            },
          ],
          nativePromise: async (pluginName, methodName, options) => {
            if (pluginName === 'NativePhone') return handleNativePhone(methodName, options)
            if (pluginName === 'AmethystLink') return { ok: true, tunnelUrl: '' }
            if (pluginName === 'App') {
              if (methodName === 'getState') return { isActive: true }
              if (methodName === 'getLaunchUrl') return { url: '' }
              if (methodName === 'getInfo') return { name: 'Amethyst', id: 'app.amethyst.companion', build: '1', version: '0.1.7' }
              return `app-cb-${++cbCounter}`
            }
            if (pluginName === 'Network') {
              if (methodName === 'getStatus') return { connected: true, connectionType: 'wifi' }
              return `net-cb-${++cbCounter}`
            }
            if (pluginName === 'Clipboard') {
              if (methodName === 'read') return { value: '', type: 'text/plain' }
              return {}
            }
            return {}
          },
          nativeCallback: () => {},
        }
      }
    },
    { nativeAndroid, lightTheme, photosData: photos, thumbDataUrl: TINY_PNG_DATA_URL },
  )
}

test('browser integration suite against built apps/web/dist', async (t) => {
  assert.ok(existsSync(DIST_DIR), 'apps/web/dist must exist (run npm run build first)')
  const exe = findChromium()
  assert.ok(exe, 'Chromium binary must be present in ~/.cache/ms-playwright or CHROMIUM_PATH')

  const server = await startDistServer(DIST_DIR)
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] })

  try {
    await t.test('Desktop Now Playing scrubber does not overlap thumbnail/artwork', async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await context.addInitScript(() => {
        localStorage.setItem('amethyst.ui.v1', JSON.stringify({ onboardingDone: true, theme: 'dark', view: 'today' }))
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })
      const page = await context.newPage()
      const pageErrors = []
      page.on('pageerror', (e) => pageErrors.push(e.message))
      await installDesktopApiStubs(page)

      await page.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await page.locator('.phx-art').first().waitFor({ timeout: 15000 })
      await page.locator('.phx-nslider.is-scrubber').first().waitFor({ timeout: 15000 })

      const metrics = await page.evaluate(() => {
        const art = document.querySelector('.phx-art')
        const badge = document.querySelector('.phx-art-badge')
        const scrubber = document.querySelector('.phx-nslider.is-scrubber')
        const sliderInput = scrubber?.querySelector('input[type="range"]') || scrubber
        return {
          art: art ? art.getBoundingClientRect().toJSON() : null,
          badge: badge ? badge.getBoundingClientRect().toJSON() : null,
          scrubber: scrubber ? scrubber.getBoundingClientRect().toJSON() : null,
          sliderInput: sliderInput ? sliderInput.getBoundingClientRect().toJSON() : null,
        }
      })

      assert.ok(metrics.art && metrics.scrubber, 'Now Playing artwork and scrubber must render')
      assert.equal(boxesOverlap(metrics.art, metrics.scrubber), false, `Scrubber overlaps artwork: ${JSON.stringify(metrics)}`)
      assert.equal(boxesOverlap(metrics.art, metrics.sliderInput), false, `Slider input overlaps artwork: ${JSON.stringify(metrics)}`)
      if (metrics.badge) {
        assert.equal(boxesOverlap(metrics.badge, metrics.scrubber), false, `Scrubber overlaps site badge: ${JSON.stringify(metrics)}`)
      }
      assert.deepEqual(pageErrors, [])
      await context.close()
    })

    await t.test('Desktop PC Photos shows collage landing when empty, sticky sidebar when populated, and responsive layout', async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await context.addInitScript(() => {
        localStorage.setItem('amethyst.ui.v1', JSON.stringify({ onboardingDone: true, theme: 'dark', view: 'today' }))
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })
      const page = await context.newPage()
      await installDesktopApiStubs(page, { emptyPhotos: true })

      await page.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: 'Photos', exact: true }).click()

      // Empty Photos landing should show collage-style preview
      const collageLocator = page.locator('[class*="collage"], [data-testid*="collage"]').first()
      await collageLocator.waitFor({ timeout: 10000 })

      // Responsive widths without horizontal overflow
      for (const width of [1440, 960, 520]) {
        await page.setViewportSize({ width, height: 860 })
        const overflow = await page.evaluate(() => {
          const sheet = document.querySelector('.phx-sheet') || document.documentElement
          return sheet.scrollWidth > sheet.clientWidth + 2
        })
        assert.equal(overflow, false, `Horizontal overflow detected at width ${width}px`)
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await context.close()

      // Populated Photos -> sticky sidebar verification
      const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 720 } })
      await ctx2.addInitScript(() => {
        localStorage.setItem('amethyst.ui.v1', JSON.stringify({ onboardingDone: true, theme: 'dark', view: 'today' }))
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })
      const page2 = await ctx2.newPage()
      await installDesktopApiStubs(page2, { emptyPhotos: false })
      await page2.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await page2.getByRole('button', { name: 'Photos', exact: true }).click()
      await page2.locator('aside[aria-label="Albums"]').waitFor({ timeout: 10000 })
      await page2.locator('.phx-photo-grid, .phx-photos-grid, [class*="photo-grid"]').first().waitFor({ timeout: 10000 })

      const stickyCheck = await page2.evaluate(() => {
        const aside = document.querySelector('aside[aria-label="Albums"]')
        const albums = document.querySelector('.phx-albums')
        const sheet = document.querySelector('.phx-sheet')
        const stage = document.querySelector('.phx-photos-stage')
        if (!aside || !sheet) return null
        if (stage) stage.style.minHeight = '1800px'
        const beforeTop = aside.getBoundingClientRect().top
        sheet.scrollTop = 420
        const afterTop = aside.getBoundingClientRect().top
        const posAside = getComputedStyle(aside).position
        const posAlbums = albums ? getComputedStyle(albums).position : ''
        return { beforeTop, afterTop, scrollTop: sheet.scrollTop, posAside, posAlbums, sheetTop: sheet.getBoundingClientRect().top }
      })
      assert.ok(stickyCheck, 'Albums sidebar and .phx-sheet must exist')
      assert.ok(
        stickyCheck.posAside === 'sticky' || stickyCheck.posAlbums === 'sticky',
        `Albums sidebar must use sticky positioning, got aside=${stickyCheck.posAside}, albums=${stickyCheck.posAlbums}`,
      )
      assert.ok(
        stickyCheck.afterTop >= stickyCheck.sheetTop - 4 && stickyCheck.afterTop <= stickyCheck.sheetTop + 96,
        `Sticky sidebar drifted on scroll: ${JSON.stringify(stickyCheck)}`,
      )
      await ctx2.close()
    })

    await t.test('Mobile MediaConsoleCard controls stay light in light mode even when html.dark is set', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
      await installMobileInitScript(context, { nativeAndroid: false, lightTheme: true })
      const page = await context.newPage()
      await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/remote/media') {
          return route.fulfill({
            json: {
              supported: true,
              player_id: 'spotify',
              app_name: 'Spotify',
              title: 'Light Surface Track',
              artist: 'Amethyst',
              status: 'Playing',
              duration: 180,
              position: 45,
              can_seek: true,
              volume: 60,
              muted: false,
            },
          })
        }
        return route.fulfill({ json: {} })
      })

      await page.goto(`${server.url}/pc/remote`, { waitUntil: 'networkidle' })
      await page.locator('.m-nslider').first().waitFor({ timeout: 15000 })

      const styles = await page.evaluate(() => {
        const htmlHasDark = document.documentElement.classList.contains('dark')
        const slider = document.querySelector('.m-nslider')
        const vtrack = document.querySelector('.m-nslider-vtrack')
        const card = document.querySelector('.m4-deck-media-card, .m4-media-card')
        const csSlider = slider ? getComputedStyle(slider) : null
        const csVtrack = vtrack ? getComputedStyle(vtrack) : null
        const csCard = card ? getComputedStyle(card) : null
        return {
          htmlHasDark,
          sliderBg: csSlider?.backgroundColor || '',
          sliderTrackVar: csSlider?.getPropertyValue('--m-ns-track').trim() || '',
          vtrackBg: csVtrack?.backgroundColor || '',
          cardBg: csCard?.backgroundColor || '',
        }
      })
      assert.equal(styles.htmlHasDark, true)
      const bgCandidate = !isTransparentColor(styles.sliderBg)
        ? styles.sliderBg
        : styles.sliderTrackVar || styles.vtrackBg
      const trackColor = parseRgb(bgCandidate)
      assert.ok(trackColor, `Expected valid light slider background/track color, got ${JSON.stringify(styles)}`)
      assert.ok(
        trackColor.r >= 200 && trackColor.g >= 200 && trackColor.b >= 200,
        `Slider rendered dark in light mode under html.dark: ${JSON.stringify(styles)}`,
      )
      await context.close()
    })

    await t.test('Mobile Native Webcam keeps #root, .m2-shell, and .m-push-sheet transparent', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
      await installMobileInitScript(context, { nativeAndroid: true, lightTheme: true })
      const page = await context.newPage()
      await page.route('**/api/**', (route) => route.fulfill({ json: {} }))

      await page.goto(`${server.url}/pc/camera`, { waitUntil: 'domcontentloaded' })
      await page.locator('.m4-dark-screen--native').waitFor({ timeout: 15000 })

      const bgInfo = await page.evaluate(() => {
        const root = document.getElementById('root')
        const flow = document.querySelector('.phone-flow')
        const shell = document.querySelector('.m2-shell')
        const sheet = document.querySelector('.m-push-sheet')
        return {
          htmlBg: getComputedStyle(document.documentElement).backgroundColor,
          bodyBg: getComputedStyle(document.body).backgroundColor,
          rootBg: root ? getComputedStyle(root).backgroundColor : null,
          flowBg: flow ? getComputedStyle(flow).backgroundColor : null,
          shellBg: shell ? getComputedStyle(shell).backgroundColor : null,
          sheetBg: sheet ? getComputedStyle(sheet).backgroundColor : null,
        }
      })

      assert.equal(isTransparentColor(bgInfo.rootBg), true, `#root not transparent: ${JSON.stringify(bgInfo)}`)
      if (bgInfo.flowBg !== null) {
        assert.equal(isTransparentColor(bgInfo.flowBg), true, `.phone-flow not transparent: ${JSON.stringify(bgInfo)}`)
      }
      assert.equal(isTransparentColor(bgInfo.shellBg), true, `.m2-shell not transparent: ${JSON.stringify(bgInfo)}`)
      if (bgInfo.sheetBg !== null) {
        assert.equal(isTransparentColor(bgInfo.sheetBg), true, `.m-push-sheet not transparent: ${JSON.stringify(bgInfo)}`)
      }
      await context.close()
    })

    await t.test('Mobile Photos supports folders, date groups, density levels, selection indicator, and long-press preview', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
      await installMobileInitScript(context, { nativeAndroid: true, lightTheme: true })
      const page = await context.newPage()
      await page.route('**/api/**', (route) => route.fulfill({ json: {} }))

      await page.goto(`${server.url}/pc/photos`, { waitUntil: 'domcontentloaded' })
      await page.locator('.m3-photo-grid').first().waitFor({ timeout: 15000 })

      // 1. Folders (All Photos / Downloads / Camera)
      const bodyText = await page.locator('body').innerText()
      assert.match(bodyText, /Downloads/i, 'Expected Downloads folder chip/tab')
      assert.match(bodyText, /Camera/i, 'Expected Camera folder chip/tab')

      // 2. Chronological date groups (not hardcoded 'Recent')
      assert.match(bodyText, /Today|Yesterday/i, 'Expected chronological date group headers')

      // 3. Density levels (multiple grid column counts)
      const initialCols = await page.evaluate(() => {
        const g = document.querySelector('.m3-photo-grid')
        return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : 0
      })
      assert.ok(initialCols >= 2, `Expected photo grid columns >= 2, got ${initialCols}`)

      const densityBtn = page.locator('[aria-label*="density" i], [aria-label*="zoom" i], [data-testid*="density"]').first()
      if (await densityBtn.count()) {
        await densityBtn.click()
        const afterCols = await page.evaluate(() => {
          const g = document.querySelector('.m3-photo-grid')
          return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : 0
        })
        assert.notEqual(afterCols, initialCols, 'Grid column density should change on density toggle')
      }

      // 4. Long-press preview & selection indicator
      const firstTile = page.locator('.m3-photo-tile').first()
      const box = await firstTile.boundingBox()
      assert.ok(box, 'First photo tile must have bounding box')
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.waitForTimeout(550)
      await page.mouse.up()

      const postLongPress = await page.evaluate(() => {
        const previewDialog = document.querySelector('[role="dialog"], .m3-preview-backdrop, .m3-photo-preview')
        const checkMark = document.querySelector('.m3-photo-check')
        const selectedTile = document.querySelector('.m3-photo-tile.is-selected, .m3-photo-tile[aria-selected="true"]')
        return {
          hasPreview: Boolean(previewDialog),
          hasCheck: Boolean(checkMark),
          hasSelected: Boolean(selectedTile),
        }
      })
      assert.ok(
        postLongPress.hasPreview || (postLongPress.hasCheck && postLongPress.hasSelected),
        `Long-press must open preview or show selection indicator: ${JSON.stringify(postLongPress)}`,
      )
      await context.close()
    })

    await t.test('Desktop shows BootScreen when backend down, mobile #pair header is unclipped, and paired mobile stays in Companion with Send-to-PC thumbnails', async () => {
      // 1. Desktop (1280x800) with failing /api/ping must NOT show Pair ("Connect your PC")
      const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
      await deskCtx.addInitScript(() => {
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })
      const deskPage = await deskCtx.newPage()
      await deskPage.route('**/api/**', (route) => route.fulfill({ status: 503, json: { detail: 'offline' } }))
      await deskPage.goto(`${server.url}/today`, { waitUntil: 'domcontentloaded' })
      await deskPage.waitForTimeout(450)
      const deskText = await deskPage.locator('body').innerText()
      assert.doesNotMatch(deskText, /Connect your PC/i, 'Desktop must stay on BootScreen when server is down')
      await deskCtx.close()

      // 2. Mobile #pair (390x844) keeps controls cleanly inside viewport (no top clip / black right strip)
      const pairCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
      const pairPage = await pairCtx.newPage()
      await pairPage.route('**/api/**', (route) => route.fulfill({ status: 503, json: { detail: 'offline' } }))
      await pairPage.goto(`${server.url}/#pair`, { waitUntil: 'domcontentloaded' })
      await pairPage.getByRole('heading', { name: /Connect your PC/i }).waitFor({ timeout: 10000 })
      const pairMetrics = await pairPage.evaluate(() => {
        const heading = document.querySelector('h1')
        const btns = Array.from(document.querySelectorAll('button')).map((b) => ({
          text: (b.innerText || b.getAttribute('aria-label') || '').trim(),
          rect: b.getBoundingClientRect().toJSON(),
        }))
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          headingRect: heading ? heading.getBoundingClientRect().toJSON() : null,
          btns,
        }
      })
      assert.ok(pairMetrics.scrollWidth <= pairMetrics.innerWidth, `Pair overflowed horizontally: ${JSON.stringify(pairMetrics)}`)
      for (const b of pairMetrics.btns) {
        if (b.rect.width === 0 && b.rect.height === 0) continue
        assert.ok(b.rect.top >= 8, `Button "${b.text}" clipped at top: ${JSON.stringify(b.rect)}`)
        assert.ok(b.rect.right <= pairMetrics.innerWidth, `Button "${b.text}" clipped on right: ${JSON.stringify(b.rect)}`)
      }
      await pairCtx.close()

      // 3. Paired native mobile stays in Companion when PC offline
      const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
      await installMobileInitScript(mobCtx, { nativeAndroid: true, lightTheme: true })
      const mobPage = await mobCtx.newPage()
      await mobPage.route('**/api/**', (route) => route.fulfill({ status: 503, json: { detail: 'offline' } }))
      await mobPage.goto(`${server.url}/`, { waitUntil: 'domcontentloaded' })
      await mobPage.locator('.m2-shell').first().waitFor({ timeout: 15000 })
      const mobOfflineText = await mobPage.locator('body').innerText()
      assert.doesNotMatch(mobOfflineText, /Connect your PC/i, 'Paired mobile must stay in Companion when PC is offline')
      await mobCtx.close()

      // 4. Connected native mobile Home shows Send-to-PC photo thumbnails (not fallback icons)
      const homeCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
      await installMobileInitScript(homeCtx, { nativeAndroid: true, lightTheme: true })
      await homeCtx.addInitScript(() => {
        localStorage.setItem('amethyst.mobile.phase2.live.v2', JSON.stringify({
          pc: { name: 'Amethyst Test PC', connected: true },
        }))
      })
      const homePage = await homeCtx.newPage()
      await homePage.route('**/api/**', async (route) => {
        const p = new URL(route.request().url()).pathname
        if (p === '/api/ping') return route.fulfill({ json: { status: 'ok', version: '0.1.0' } })
        if (p === '/api/phone/state') return route.fulfill({ json: { device: { id: 'dev-1', online: true }, devices: { 'dev-1': { online: true } } } })
        return route.fulfill({ json: {} })
      })
      await homePage.goto(`${server.url}/`, { waitUntil: 'domcontentloaded' })
      await homePage.locator('.m2-send-photo-tile img').first().waitFor({ timeout: 10000 })
      const homeState = await homePage.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('.m2-send-photo-tile img')).map((img) => img.getAttribute('src') || '')
        return {
          thumbImgs: imgs.filter((src) => src.startsWith('data:image/')),
        }
      })
      assert.ok(homeState.thumbImgs.length > 0, `Expected Home Send-to-PC photo thumbnails, found ${JSON.stringify(homeState)}`)
      await homeCtx.close()
    })

    await t.test('Desktop isolated wireless mirror window (?phoneMirror=1) renders stage and controls cleanly', async () => {
      const ctx = await browser.newContext({ viewport: { width: 440, height: 860 } })
      const page = await ctx.newPage()
      const pageErrors = []
      page.on('pageerror', (e) => pageErrors.push(e.message))
      await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
      await page.goto(`${server.url}/?phoneMirror=1&device=dev-1&app=com.example.chat&name=ChatApp`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: 'Back' }).waitFor({ timeout: 10000 })
      const title = await page.title()
      assert.match(title, /ChatApp/i)
      const controls = await page.evaluate(() => ({
        hasCanvas: Boolean(document.querySelector('canvas')),
        hasQuality: Boolean(document.querySelector('select[aria-label="Stream quality"]')),
        hasHome: Boolean(Array.from(document.querySelectorAll('button')).find((b) => /Home/i.test(b.innerText))),
        hasRecents: Boolean(Array.from(document.querySelectorAll('button')).find((b) => /Recents/i.test(b.innerText))),
      }))
      assert.equal(controls.hasCanvas, true)
      assert.equal(controls.hasQuality, true)
      assert.equal(controls.hasHome, true)
      assert.equal(controls.hasRecents, true)
      assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`)
      await ctx.close()
    })

    await t.test('Desktop Notifications renders rich MessagingStyle details and Messages persists chat history across reload', async () => {
      const sampleNotifs = [
        {
          id: 'notif-rich-1',
          key: '0|com.whatsapp|1|null|1000',
          package: 'com.whatsapp',
          app: 'WhatsApp',
          title: 'Design Crew',
          conversationTitle: 'Design Crew',
          subtext: 'Team Workspace',
          category: 'msg',
          text: 'Maya: Latest build is live on TestFlight',
          bigText: 'Maya: Latest build is live on TestFlight — check screenshots in #release.',
          messages: [
            { sender: 'Liam', text: 'Did the Android apk build pass?', time: Date.now() - 120_000 },
            { sender: 'Maya', text: 'Latest build is live on TestFlight', time: Date.now() - 60_000 },
          ],
          postTime: Date.now() - 60_000,
          canReply: true,
        },
      ]
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await context.addInitScript(() => {
        localStorage.setItem('amethyst.ui.v1', JSON.stringify({ onboardingDone: true, theme: 'dark', view: 'today' }))
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })

      // 1. First load receives rich notifications and opens Notifications & Messages tabs
      let phase = 'with-notifs'
      const page = await context.newPage()
      await installDesktopApiStubs(page, { notifications: sampleNotifs })

      await page.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: /^Notifications/ }).click()
      await page.getByText('Team Workspace').waitFor({ timeout: 10000 })
      const notifText = await page.locator('.phx-sheet').innerText()
      assert.match(notifText, /Design Crew/)
      assert.match(notifText, /Did the Android apk build pass\?/)
      assert.match(notifText, /Team Workspace/)
      await page.getByLabel('PC notification panel').waitFor({ timeout: 5000 })
      await page.getByLabel('Phone shade media').waitFor({ timeout: 5000 })

      // Switch to Messages so chat-app history cache is hydrated
      await page.getByRole('button', { name: /^Messages/ }).click()
      await page.getByText('Did the Android apk build pass?').waitFor({ timeout: 10000 })

      // 2. New page in same context with ZERO notifications from phone retains chat-app history
      phase = 'empty-after-clear'
      const page2 = await context.newPage()
      await installDesktopApiStubs(page2, { notifications: phase === 'empty-after-clear' ? [] : sampleNotifs })
      await page2.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await page2.locator('.phx-ttab', { hasText: 'Messages' }).click()
      await page2.getByText('Did the Android apk build pass?').waitFor({ timeout: 10000 })
      await context.close()
    })

    await t.test('Desktop Share Transfers and Folder Sync support thumbnails, previews, copy-to-synced, and 2-way sync', async () => {
      const nowSec = Date.now() / 1000
      const issuedOps = []
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await context.addInitScript(() => {
        localStorage.setItem('amethyst.ui.v1', JSON.stringify({ onboardingDone: true, theme: 'dark', view: 'today' }))
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })
      const page = await context.newPage()
      await installDesktopApiStubs(page, {
        initialTransfers: [
          {
            name: 'shot.png',
            kind: 'image',
            hasThumb: true,
            mime: 'image/png',
            size: 120,
            size_human: '120 B',
            modified: nowSec,
          },
          {
            name: 'report.txt',
            kind: 'doc',
            hasThumb: false,
            mime: 'text/plain',
            size: 42,
            size_human: '42 B',
            modified: nowSec - 10,
            previewText: 'Quarterly sync verification payload',
          },
        ],
        initialSharedFiles: [
          {
            name: 'shared-ok.txt',
            kind: 'doc',
            hasThumb: false,
            mime: 'text/plain',
            size: 24,
            size_bytes: 24,
            size_human: '24 B',
            modified: nowSec - 120,
          },
          {
            name: 'pc-only.md',
            kind: 'code',
            hasThumb: false,
            mime: 'text/markdown',
            size: 30,
            size_bytes: 30,
            size_human: '30 B',
            modified: nowSec - 20,
          },
        ],
        initialPhoneSharedFiles: [
          {
            name: 'shared-ok.txt',
            mime: 'text/plain',
            size: 24,
            modified: (nowSec - 120) * 1000,
            uri: 'content://media/external/downloads/shared-ok.txt',
            relativePath: 'Downloads/Amethyst/shared-ok.txt',
          },
          {
            name: 'phone-only.png',
            mime: 'image/png',
            size: 88,
            modified: (nowSec - 5) * 1000,
            uri: 'content://media/external/downloads/phone-only.png',
            relativePath: 'Downloads/Amethyst/phone-only.png',
          },
        ],
        onCommand: (cmd) => issuedOps.push(cmd),
      })

      await page.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: /^Share$/ }).click()
      const sharePivot = page.getByRole('navigation', { name: 'Share sections' })
      await sharePivot.getByRole('button', { name: 'Transfers' }).click()

      // Thumbnail for shot.png loads cleanly and Preview opens modal with UTF-8 snippet
      await page.getByRole('button', { name: 'Preview report.txt' }).waitFor({ timeout: 10000 })
      await page.waitForFunction(() => {
        const imgs = Array.from(document.querySelectorAll('.phx-file-thumb'))
        return imgs.some((img) => img.complete && img.naturalWidth > 0)
      }, null, { timeout: 5000 })

      await page.getByRole('button', { name: 'Preview report.txt' }).click()
      await page.getByText('Quarterly sync verification payload').waitFor({ timeout: 5000 })
      await page.getByRole('button', { name: 'Close preview' }).click()

      // Copy transfer file to ~/Amethyst Synced, then inspect Folder sync
      const reportRow = page.locator('.phx-file-row', { hasText: 'report.txt' })
      await reportRow.getByRole('button', { name: /Add to Synced/i }).click()

      await sharePivot.getByRole('button', { name: 'Folder sync' }).click()
      await page.getByText('phone-only.png', { exact: true }).waitFor({ timeout: 10000 })
      await page.getByText('pc-only.md', { exact: true }).waitFor({ timeout: 10000 })
      await page.getByText('report.txt', { exact: true }).waitFor({ timeout: 10000 })

      const beforeSyncText = await page.locator('.phx-sheet').innerText()
      assert.match(beforeSyncText, /Phone only/)
      assert.match(beforeSyncText, /PC only/)
      assert.match(beforeSyncText, /Synced/)

      await page.getByRole('button', { name: /Sync with phone/i }).click()
      await page.getByText(/Folder synced/i).waitFor({ timeout: 10000 })

      assert.ok(issuedOps.some((c) => c.op === 'files.pull' && c.payload?.name === 'pc-only.md'))
      assert.ok(issuedOps.some((c) => c.op === 'files.pull' && c.payload?.name === 'report.txt'))
      assert.ok(issuedOps.some((c) => c.op === 'files.uploadShared' && c.payload?.name === 'phone-only.png'))

      await page.getByPlaceholder('Filter synced files').fill('phone-only')
      const filteredText = await page.locator('.phx-sheet').innerText()
      assert.match(filteredText, /phone-only\.png/)
      assert.doesNotMatch(filteredText, /pc-only\.md/)

      await context.close()
    })

    await t.test('Desktop Apps Wireless ADB wizard supports 1-click USB conversion and code-only mDNS pairing', async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await context.addInitScript(() => {
        localStorage.setItem('amethyst.ui.v1', JSON.stringify({ onboardingDone: true, theme: 'dark', view: 'today' }))
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })

      // 1. USB plugged in -> 1-click switch to Wireless ADB
      const pageUsb = await context.newPage()
      await installDesktopApiStubs(pageUsb, {
        initialAdbState: {
          adbInstalled: true,
          scrcpyInstalled: true,
          ready: true,
          mode: 'ready_usb',
          usbSerial: '10BD6N042K000F3',
          wirelessSerial: null,
          unauthorizedSerial: null,
          devices: [{ serial: '10BD6N042K000F3', state: 'device', kind: 'usb', authorized: true, model: 'V2246' }],
          phoneIp: '192.168.1.42',
          mdnsPairing: [],
          mdnsConnect: [],
          pairSuggestion: { host: '192.168.1.42', port: null, source: 'phone' },
          phoneFlags: { developerOptions: true, wirelessDebug: false },
        },
      })
      await pageUsb.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await pageUsb.getByRole('button', { name: /^Apps$/ }).click()
      await pageUsb.getByRole('button', { name: /USB ADB · Switch to Wireless/i }).click()
      await pageUsb.getByRole('button', { name: /Enable Wireless with 1 click/i }).click()
      await pageUsb.getByText(/Ready to go \(192\.168\.1\.42:5555\)/i).waitFor({ timeout: 5000 })
      await pageUsb.getByRole('button', { name: /Wireless ADB · Ready/i }).waitFor({ timeout: 5000 })
      await pageUsb.close()

      // 2. Pure wireless pairing with auto-detected mDNS port + 6-digit code only
      const issuedOps = []
      const pagePair = await context.newPage()
      await installDesktopApiStubs(pagePair, {
        initialAdbState: {
          adbInstalled: true,
          scrcpyInstalled: true,
          ready: false,
          mode: 'pairing_detected',
          usbSerial: null,
          wirelessSerial: null,
          unauthorizedSerial: null,
          devices: [],
          phoneIp: '192.168.1.42',
          mdnsPairing: [{ name: 'adb-test', host: '192.168.1.42', port: 37123, target: '192.168.1.42:37123' }],
          mdnsConnect: [],
          pairSuggestion: { host: '192.168.1.42', port: 37123, source: 'mdns' },
          phoneFlags: { developerOptions: true, wirelessDebug: false },
        },
        onCommand: (cmd) => issuedOps.push(cmd),
      })
      await pagePair.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await pagePair.getByRole('button', { name: /^Apps$/ }).click()
      await pagePair.getByRole('button', { name: /Wireless ADB/i }).click()
      await pagePair.getByText('Detected 192.168.1.42:37123').waitFor({ timeout: 5000 })
      await pagePair.getByRole('button', { name: /Open on phone/i }).click()
      assert.ok(issuedOps.some((c) => c.op === 'perm.ask' && c.payload?.permission === 'wireless'))

      await pagePair.getByLabel('Pairing code').fill('654321')
      await pagePair.getByRole('button', { name: /Connect Wirelessly/i }).click()
      await pagePair.getByText(/Ready to go \(192\.168\.1\.42:40111\)/i).waitFor({ timeout: 5000 })
      const pairCall = issuedOps.find((c) => c.op === 'adb.pair')
      assert.ok(pairCall)
      assert.equal(pairCall.payload.code, '654321')
      assert.equal(pairCall.payload.host, '192.168.1.42')
      assert.equal(pairCall.payload.port, 37123)

      await context.close()
    })

    await t.test('Desktop Notifications deduplicates handles, invokes action buttons, and submits quick reply', async () => {
      const issuedOps = []
      const sampleNotifs = [
        {
          id: 'ig-key-1',
          key: '0|com.instagram.android|42|null|1000',
          package: 'com.instagram.android',
          app: 'Instagram',
          title: 'wayne._ig',
          conversationTitle: 'wayne._ig: Patootie',
          text: 'Patootie: See you at 6!',
          postTime: Date.now() - 20_000,
          canReply: true,
          actions: [
            { index: 0, title: 'Mark as read', reply: false },
            { index: 1, title: 'Reply', reply: true },
          ],
        },
      ]
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await context.addInitScript(() => {
        localStorage.setItem('amethyst.ui.v1', JSON.stringify({ onboardingDone: true, theme: 'dark', view: 'today' }))
        localStorage.setItem('amethyst.ui.forceDesktop', '1')
      })
      const page = await context.newPage()
      await installDesktopApiStubs(page, {
        notifications: sampleNotifs,
        onCommand: (cmd) => issuedOps.push(cmd),
      })

      await page.goto(`${server.url}/today`, { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: /^Notifications/ }).click()
      await page.getByText('wayne._ig: Patootie').waitFor({ timeout: 10000 })
      const sheetText = await page.locator('.phx-sheet').innerText()
      assert.equal(sheetText.includes('wayne._ig (wayne._ig: Patootie)'), false)

      // Unread filter tab is present
      await page.getByRole('tab', { name: /^Unread/ }).click()
      await page.getByText('wayne._ig: Patootie').waitFor({ timeout: 5000 })

      // Clickable Android action button ('Mark as read') triggers notification.action
      await page.locator('.phx-notif-act-btn', { hasText: 'Mark as read' }).click()
      const actCmd = issuedOps.find((c) => c.op === 'notification.action')
      assert.ok(actCmd)
      assert.equal(actCmd.payload.key, '0|com.instagram.android|42|null|1000')
      assert.equal(actCmd.payload.index, 0)

      // Switch back to Inbox and reply inline
      await page.getByRole('tab', { name: /^Inbox/ }).click()
      await page.getByRole('button', { name: /Reply to wayne\._ig: Patootie/i }).click()
      await page.getByRole('button', { name: 'On my way' }).click()
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      const replyCmd = issuedOps.find((c) => c.op === 'notification.reply')
      assert.ok(replyCmd)
      assert.equal(replyCmd.payload.text, 'On my way')

      await page.getByLabel('PC chime for alerts').waitFor({ timeout: 5000 })
      await context.close()
    })
  } finally {
    await browser.close()
    await server.close()
  }
})
