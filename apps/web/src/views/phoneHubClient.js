import { api, getAuthHeaders, getBase } from '../api.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const READ_CACHE_TTLS = {
  'control.get': 5000,
  'status.get': 8000,
  'calls.recents': 30000,
  'contacts.list': 60000,
  'apps.list': 60000,
  'apps.icons': 300000,
  'photos.list': 30000,
  'photos.thumbnail': 300000,
  'sms.threads': 20000,
  'sms.messages': 20000,
  'notifications.list': 10000,
}
const SWR_STALE_MULTIPLIER = 4
const MAX_CACHE_ENTRIES = 500

const MUTATION_INVALIDATIONS = {
  'control.set': ['control.', 'status.'],
  'apps.launch': ['status.'],
  'notification.dismiss': ['notifications.'],
  'notifications.dismiss': ['notifications.'],
  'notification.reply': ['notifications.'],
  'notifications.reply': ['notifications.'],
  'sms.send': ['sms.'],
  'calls.dial': ['calls.'],
  'clipboard.set': ['clipboard.'],
  'files.delete': ['files.'],
}

const _commandCache = new Map()
const _inFlightCommands = new Map()

function canonicalPayload(payload) {
  if (!payload || typeof payload !== 'object') return '{}'
  if (Array.isArray(payload)) return JSON.stringify(payload)
  const keys = Object.keys(payload).filter((k) => payload[k] !== undefined).sort()
  const ordered = {}
  for (const k of keys) ordered[k] = payload[k]
  return JSON.stringify(ordered)
}

function commandCacheKey(deviceId, op, payload) {
  return `${deviceId || ''}::${op || ''}::${canonicalPayload(payload)}`
}

function setCommandCacheEntry(key, data, ttlMs) {
  if (!ttlMs || ttlMs <= 0) return
  const now = Date.now()
  if (_commandCache.has(key)) _commandCache.delete(key)
  _commandCache.set(key, {
    data,
    updatedAt: now,
    expiresAt: now + ttlMs,
    staleUntil: now + ttlMs * SWR_STALE_MULTIPLIER,
  })
  while (_commandCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = _commandCache.keys().next().value
    if (oldestKey === undefined) break
    _commandCache.delete(oldestKey)
  }
}

export function getCachedPhoneCommand(deviceId, op, payload = {}) {
  if (!deviceId || !op) return null
  const key = commandCacheKey(deviceId, op, payload)
  const entry = _commandCache.get(key)
  if (!entry) return null
  const now = Date.now()
  if (now >= entry.staleUntil) {
    _commandCache.delete(key)
    return null
  }
  return {
    data: entry.data,
    stale: now >= entry.expiresAt,
    updatedAt: entry.updatedAt,
  }
}

export function invalidatePhoneCache(deviceId, opPrefix = '') {
  const prefix = deviceId
    ? `${deviceId}::${opPrefix || ''}`
    : null
  for (const key of Array.from(_commandCache.keys())) {
    if (prefix) {
      if (key.startsWith(prefix)) _commandCache.delete(key)
    } else if (!opPrefix || key.includes(`::${opPrefix}`)) {
      _commandCache.delete(key)
    }
  }
}

export function clearPhoneCommandCache() {
  _commandCache.clear()
  _inFlightCommands.clear()
}

export function getPhoneClientCacheStats() {
  return {
    cachedEntries: _commandCache.size,
    inFlightCount: _inFlightCommands.size,
  }
}

export function formatGreeting(now = new Date()) {
  const hour = now.getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

export function formatFullDate(now = new Date()) {
  return now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
}

export function extractOtpCode(text) {
  const m = String(text || '').match(/\b(\d{4,8})\b/)
  return m ? m[1] : null
}

export function extractFirstUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s]+/i)
  return m ? m[0] : null
}

export function parseStructuredOutput(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  const text = typeof raw === 'string' ? raw.trim() : JSON.stringify(raw)
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed
    if (parsed && typeof parsed === 'object') return [parsed]
  } catch {
    // Parse line-oriented CLI output
  }
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, idx) => ({ id: `row-${idx}`, raw: line }))
}

async function executeNativePhoneCommandRaw(deviceId, op, payload = {}, timeoutMs = 20000) {
  const queued = await api.phoneEnqueue(deviceId, op, payload)
  const commandId = queued?.command?.id
  if (!commandId) throw new Error('Phone bridge did not return a command ID')
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const remainingSec = Math.max(1, Math.min(8, Math.ceil((deadline - Date.now()) / 1000)))
    const cur = await api.get(`/phone/commands/${encodeURIComponent(commandId)}?wait=${remainingSec}`)
    const row = cur?.command
    if (!row) throw new Error('Command expired or missing')
    if (row.state === 'done') return row.result
    if (row.state === 'failed') throw new Error(row.error || 'Phone operation failed')
    if (row.state === 'expired') throw new Error('Phone did not respond in time')
    await sleep(40)
  }
  throw new Error('Phone did not respond in time')
}

export async function runNativePhoneCommand(deviceId, op, payload = {}, timeoutMs = 20000, options = {}) {
  if (!deviceId) throw new Error('No phone selected')
  const ttlMs = READ_CACHE_TTLS[op] || 0
  const key = commandCacheKey(deviceId, op, payload)
  const force = Boolean(options?.force)

  if (ttlMs > 0 && !force) {
    const entry = _commandCache.get(key)
    if (entry) {
      const now = Date.now()
      if (now < entry.expiresAt) {
        _commandCache.delete(key)
        _commandCache.set(key, entry)
        return entry.data
      }
      if (options?.swr && now < entry.staleUntil) {
        if (!_inFlightCommands.has(key)) {
          const bg = executeNativePhoneCommandRaw(deviceId, op, payload, timeoutMs)
            .then((fresh) => {
              setCommandCacheEntry(key, fresh, ttlMs)
              options?.onRevalidate?.(fresh)
              return fresh
            })
            .catch(() => entry.data)
            .finally(() => { _inFlightCommands.delete(key) })
          _inFlightCommands.set(key, bg)
        }
        return entry.data
      }
    }
  }

  if (!force && _inFlightCommands.has(key)) {
    return _inFlightCommands.get(key)
  }

  const runPromise = executeNativePhoneCommandRaw(deviceId, op, payload, timeoutMs)
    .then((result) => {
      if (ttlMs > 0) {
        setCommandCacheEntry(key, result, ttlMs)
      }
      const invalidates = MUTATION_INVALIDATIONS[op]
      if (invalidates) {
        for (const prefix of invalidates) invalidatePhoneCache(deviceId, prefix)
      }
      return result
    })
    .finally(() => {
      if (_inFlightCommands.get(key) === runPromise) {
        _inFlightCommands.delete(key)
      }
    })

  _inFlightCommands.set(key, runPromise)
  return runPromise
}

export async function getPhoneSoundPrefs() {
  return api.get('/phone/sound')
}

export async function setPhoneSoundPrefs(prefs) {
  return api.post('/phone/sound', prefs)
}

export async function getPhoneNotificationPrefs() {
  return api.get('/phone/notifications/prefs')
}

export async function setPhoneNotificationPrefs(prefs) {
  return api.post('/phone/notifications/prefs', prefs)
}

export async function runHostPowerAction(action) {
  return api.post(`/remote/power/${encodeURIComponent(action)}`, {})
}

export function subscribeRemoteDesktopWs({ onSnapshot, onEvent, onLatency } = {}) {
  if (typeof WebSocket === 'undefined') return { send: () => false, close: () => {} }
  let closed = false
  let ws = null
  let reconnectTimer = null
  let pingTimer = null
  let retryMs = 600

  const wsUrl = () => {
    const base = getBase().replace(/^http/i, 'ws').replace(/\/+$/, '')
    const sep = base.includes('?') ? '&' : '?'
    return `${base}/remote/ws${sep}client=amethyst-web`
  }

  const send = (payload) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    try {
      ws.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  const connect = () => {
    if (closed) return
    try {
      ws = new WebSocket(wsUrl())
    } catch {
      reconnectTimer = window.setTimeout(connect, retryMs)
      return
    }

    ws.onopen = () => {
      retryMs = 600
      send({ type: 'auth_hello', client: 'amethyst-web', protocol: 'amethyst-link/2' })
      send({ type: 'ping', time: performance.now() })
      pingTimer = window.setInterval(() => {
        send({ type: 'ping', time: performance.now() })
      }, 5000)
    }

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return
      try {
        const msg = JSON.parse(ev.data)
        if (msg.type === 'pong' && typeof msg.time === 'number') {
          onLatency?.(Math.max(1, Math.round(performance.now() - msg.time)))
          return
        }
        if (msg.type === 'sync_event') {
          if (msg.event === 'snapshot') {
            onSnapshot?.(msg.data || {})
          } else {
            onEvent?.(msg.event, msg.data)
          }
        }
      } catch {
        // Ignore malformed frame
      }
    }

    ws.onclose = () => {
      if (pingTimer) {
        window.clearInterval(pingTimer)
        pingTimer = null
      }
      if (!closed) {
        retryMs = Math.min(8000, Math.round(retryMs * 1.5))
        reconnectTimer = window.setTimeout(connect, retryMs)
      }
    }
  }

  connect()

  return {
    send,
    close: () => {
      closed = true
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      if (pingTimer) window.clearInterval(pingTimer)
      if (ws) {
        try { ws.close() } catch {}
      }
    },
  }
}

export async function runNectarLinkFeature(feature, deviceId, params = {}) {
  return api.post('/nectarlink/features/execute', {
    feature,
    device: deviceId || null,
    params,
    confirmed: true,
  })
}

export async function uploadForNectarLinkSend(file) {
  const form = new FormData()
  form.append('confirmed', 'true')
  form.append('file', file)
  const res = await fetch(`${getBase()}/nectarlink/files`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: form,
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.detail || `Upload failed (${res.status})`)
  }
  return res.json()
}

export async function uploadPhoneFile(file) {
  return api.uploadRemoteFile(file)
}

export async function askPhonePermission(deviceId, permission, reason = '') {
  if (!deviceId) throw new Error('No phone selected')
  return api.post('/phone/permissions/ask', { device_id: deviceId, permission, reason })
}

export function subscribePhoneEvents(deviceId, { onSnapshot, onSync, onStatus } = {}) {
  if (typeof EventSource === 'undefined') {
    onStatus?.({ connected: false })
    return () => {}
  }
  const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''
  const source = new EventSource(`${getBase()}/phone/events/stream${qs}`)
  source.addEventListener('open', () => {
    onStatus?.({ connected: true })
  })
  source.addEventListener('error', () => {
    onStatus?.({ connected: source.readyState === EventSource.OPEN })
  })
  source.addEventListener('snapshot', (ev) => {
    onStatus?.({ connected: true })
    try {
      const data = JSON.parse(ev.data)
      onSnapshot?.(data)
    } catch {
      // Ignore malformed snapshot frame
    }
  })
  source.addEventListener('sync', (ev) => {
    onStatus?.({ connected: true })
    try {
      const msg = JSON.parse(ev.data)
      onSync?.(msg)
    } catch {
      // Ignore malformed sync frame
    }
  })
  return () => {
    onStatus?.({ connected: false })
    source.close()
  }
}

export async function loadPhoneHubBaseSnapshot() {
  const [
    nlStatusRes,
    devicesRes,
    phoneStateRes,
    remoteStatusRes,
    mediaRes,
    clipRes,
    auditRes,
    remoteFilesRes,
    phoneFilesRes,
  ] = await Promise.allSettled([
    api.nectarlinkStatus(),
    api.devices(),
    api.get('/phone/state'),
    api.remoteStatus(),
    api.get('/remote/media'),
    api.remoteClipboardGet(),
    api.get('/remote/audit?limit=15'),
    api.remoteFiles(),
    api.phoneFiles(),
  ])

  const nlAvailable = nlStatusRes.status === 'fulfilled' && nlStatusRes.value?.available === true
  let nlDevices = []
  if (nlAvailable) {
    try {
      const nlDevRes = await api.nectarlinkDevices()
      nlDevices = Array.isArray(nlDevRes?.devices) ? nlDevRes.devices : []
    } catch {
      nlDevices = []
    }
  }

  const allPaired = devicesRes.status === 'fulfilled' && Array.isArray(devicesRes.value?.devices)
    ? devicesRes.value.devices
    : []
  const liveState = phoneStateRes.status === 'fulfilled' && phoneStateRes.value ? phoneStateRes.value : {}
  const liveDevices = liveState?.devices || {}
  const nativePhones = allPaired
    .filter((d) => d.role === 'control' && !d.revoked_at)
    .sort((a, b) => {
      const aLive = Number(liveDevices[a.id]?.last_seen || 0)
      const bLive = Number(liveDevices[b.id]?.last_seen || 0)
      if (aLive !== bLive) return bLive - aLive
      const aSeen = a.last_seen_at ? Date.parse(a.last_seen_at) || 0 : 0
      const bSeen = b.last_seen_at ? Date.parse(b.last_seen_at) || 0 : 0
      return bSeen - aSeen
    })

  const pcHostname =
    remoteStatusRes.status === 'fulfilled' && remoteStatusRes.value?.host?.hostname
      ? remoteStatusRes.value.host.hostname
      : 'this PC'

  const media =
    mediaRes.status === 'fulfilled' && mediaRes.value
      ? mediaRes.value
      : { title: 'Nothing playing', artist: 'No active media', playing: false, muted: false, volume: null }

  const pcClipboard =
    clipRes.status === 'fulfilled' && typeof clipRes.value?.text === 'string'
      ? clipRes.value.text
      : ''

  const auditRows =
    auditRes.status === 'fulfilled' && Array.isArray(auditRes.value?.audit)
      ? auditRes.value.audit
      : []

  const receivedFiles = [
    ...(phoneFilesRes.status === 'fulfilled' && Array.isArray(phoneFilesRes.value?.files)
      ? phoneFilesRes.value.files.map((f) => ({ ...f, source: 'phone', url: api.phoneFileUrl(f.name) }))
      : []),
    ...(remoteFilesRes.status === 'fulfilled' && Array.isArray(remoteFilesRes.value?.files)
      ? remoteFilesRes.value.files.map((f) => ({
          ...f,
          source: 'transfers',
          url: `${getBase()}/remote/files/download/${encodeURIComponent(f.name)}`,
        }))
      : []),
  ]

  let nlFiles = []
  let nlSession = null
  if (nlAvailable) {
    const [nlFilesRes, nlSessRes] = await Promise.allSettled([
      api.get('/nectarlink/files'),
      api.get('/nectarlink/session'),
    ])
    if (nlFilesRes.status === 'fulfilled' && Array.isArray(nlFilesRes.value?.files)) {
      nlFiles = nlFilesRes.value.files.map((f) => ({ ...f, source: 'nectarlink' }))
    }
    if (nlSessRes.status === 'fulfilled' && nlSessRes.value) {
      nlSession = nlSessRes.value
    }
  }

  return {
    nlAvailable,
    nlDevices,
    nlFiles,
    nlSession,
    nativePhones,
    liveState,
    pcHostname,
    media,
    pcClipboard,
    auditRows,
    receivedFiles,
  }
}

