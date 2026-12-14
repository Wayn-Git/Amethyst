import { api, getAuthHeaders, getBase } from '../api.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

export async function runNativePhoneCommand(deviceId, op, payload = {}, timeoutMs = 20000) {
  if (!deviceId) throw new Error('No phone selected')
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

export async function getPhoneSoundPrefs() {
  return api.get('/phone/sound')
}

export async function setPhoneSoundPrefs(prefs) {
  return api.post('/phone/sound', prefs)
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
      send({ type: 'ping', time: Date.now() })
      pingTimer = window.setInterval(() => {
        send({ type: 'ping', time: Date.now() })
      }, 10000)
    }

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return
      try {
        const msg = JSON.parse(ev.data)
        if (msg.type === 'pong' && typeof msg.time === 'number') {
          onLatency?.(Math.max(1, Math.round(Date.now() - msg.time)))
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

export function subscribePhoneEvents(deviceId, { onSnapshot, onSync } = {}) {
  if (typeof EventSource === 'undefined') return () => {}
  const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''
  const source = new EventSource(`${getBase()}/phone/events/stream${qs}`)
  source.addEventListener('snapshot', (ev) => {
    try {
      const data = JSON.parse(ev.data)
      onSnapshot?.(data)
    } catch {
      // Ignore malformed snapshot frame
    }
  })
  source.addEventListener('sync', (ev) => {
    try {
      const msg = JSON.parse(ev.data)
      onSync?.(msg)
    } catch {
      // Ignore malformed sync frame
    }
  })
  return () => {
    source.close()
  }
}

export async function loadPhoneHubBaseSnapshot() {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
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
  const pingMs = Math.max(
    1,
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  )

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
      ? {
          title: mediaRes.value.now_playing?.title || mediaRes.value.title || 'Nothing playing',
          artist: mediaRes.value.now_playing?.artist || mediaRes.value.artist || 'No active media',
          playing: String(mediaRes.value.status || '').toLowerCase() === 'playing',
          muted: Boolean(mediaRes.value.muted),
          volume: typeof mediaRes.value.volume === 'number' ? mediaRes.value.volume : null,
        }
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
    pingMs,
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

