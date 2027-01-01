import { storedIdentity, isNativeMobile, initializeCredentials } from './lib/credentials.js'
import { getCachedTunnelUrl } from './lib/phone/link.js'
import { safeStorage } from './lib/storage.js'
import { getTransportManager } from './lib/sync/transportManager.js'
/* Where the API is.

   Empty in development and in the single-process build, where the API is served
   from the same origin as this bundle and `/api` is a relative path. Set
   `VITE_API_BASE` at build time to point a separately deployed interface at a
   separately deployed backend -- a Vercel frontend at a Render service, say.
   Trailing slashes are trimmed so `https://host/` and `https://host` mean the
   same thing rather than producing `https://host//api`. */
export const API_ORIGIN = (import.meta.env?.VITE_API_BASE || '').trim().replace(/\/+$/, '')

export function getApiOrigin() {
  if (API_ORIGIN) return API_ORIGIN
  try {
    const tmState = getTransportManager?.()?.getState?.()
    const tmHost = tmState?.hostUrl
    if (tmHost) {
      const u = tmHost.replace(/\/+$/, '')
      if (u && (tmState?.path === 'direct' || tmState?.path === 'relayed') && (tmState?.path === 'relayed' || (!u.includes('localhost') && !u.includes('127.0.0.1')))) {
        return u
      }
    }
    const tunnelUrl = isNativeMobile() ? getCachedTunnelUrl() : ''
    if (tunnelUrl && tmState?.path && tmState.path !== 'direct') {
      return tunnelUrl.replace(/\/+$/, '')
    }
    const pcHost = safeStorage.getItem('amethyst.pc_host')
    if (pcHost) {
      const u = pcHost.replace(/\/+$/, '')
      if (u === 'http://127.0.0.1:8000' && isNativeMobile()) {
        return u
      }
    }
    if (pcHost) {
      const u = pcHost.replace(/\/+$/, '')
      if (u && (!u.includes('localhost') && !u.includes('127.0.0.1') || isNativeMobile())) {
        return u
      }
    }
    const raw = storedIdentity()
    if (raw?.hostUrl) {
      const u = raw.hostUrl.replace(/\/+$/, '')
      if (!u.includes('localhost') && !u.includes('127.0.0.1')) {
        return u
      }
      if (!isNativeMobile() && typeof window !== 'undefined' && window.location.origin !== u) {
        return u
      }
    }
    const rawId = safeStorage.getItem('amethyst.sync.identity.v1')
    if (rawId) {
      try {
        const parsed = JSON.parse(rawId)
        if (parsed?.hostUrl) {
          const u = parsed.hostUrl.replace(/\/+$/, '')
          if (!u.includes('localhost') && !u.includes('127.0.0.1')) return u
        }
      } catch {}
    }
    const rawBundle = safeStorage.getItem('amethyst.v2.bundle')
    if (rawBundle) {
      try {
        const b = JSON.parse(rawBundle)
        const hostList = Array.isArray(b?.hosts) ? b.hosts : (b?.host ? [b.host] : [])
        const validHost = hostList.find((h) => h && !h.includes('localhost') && !h.includes('127.0.0.1')) || hostList[0]
        const port = b?.api_port || 8000
        if (validHost) {
          return validHost.startsWith('http') ? validHost : `http://${validHost}:${port}`
        }
      } catch {}
    }
  } catch {}
  if (isNativeMobile()) {
    try {
      const pcHost = safeStorage.getItem('amethyst.pc_host')
      if (pcHost) return pcHost.replace(/\/+$/, '')
      const id = storedIdentity()
      if (id?.hostUrl) return id.hostUrl.replace(/\/+$/, '')
    } catch {}
    return ''
  }
  return ''
}

export function getBase() {
  const origin = getApiOrigin()
  return origin ? `${origin}/api` : `${API_ORIGIN}/api`
}

export function getClientHeaders() {
  return {
    'X-Amethyst-Client': isNativeMobile() ? 'app.amethyst.companion' : 'amethyst-web',
    'X-Amethyst-Protocol': 'amethyst-link/2',
  }
}

export function getAuthHeaders() {
  try {
    const raw = storedIdentity()
    if (raw) {
      const id = raw
      if (id?.token) {
        return {
          Authorization: `Bearer ${id.token}`,
          'X-Amethyst-Device-Token': id.token,
          ...getClientHeaders(),
        }
      }
    }
  } catch {}
  return getClientHeaders()
}

export function getAuthToken() {
  try {
    const raw = storedIdentity()
    return raw?.token || ''
  } catch {
    return ''
  }
}

export async function getAuthHeadersAsync() {
  await initializeCredentials()
  return getAuthHeaders()
}

export async function getAuthTokenAsync() {
  await initializeCredentials()
  return getAuthToken()
}

export function appendAuthToken(url) {
  if (!url) return ''
  const token = getAuthToken()
  if (!token || url.includes('token=')) return url
  // Only append auth tokens to local/internal API endpoints, never to external CDNs (YouTube, Unsplash, Twitter, etc.)
  if (/^https?:\/\//i.test(url)) {
    const origin = getApiOrigin() || API_ORIGIN
    if (!url.startsWith(origin) && !url.includes('/api/library/') && !url.includes('/api/remote/')) {
      return url
    }
  }
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}token=${encodeURIComponent(token)}`
}

const BASE = `${API_ORIGIN}/api`

/* Waking the backend.

   A free-tier container is stopped when nothing has asked it for anything, and
   the request that wakes it waits out a cold start -- tens of seconds, during
   which every call the interface makes on mount is queued behind the same boot.
   Rendering a blank page for that long reads as a broken deploy.

   So: one request goes out the moment this module is evaluated, which is before
   React has mounted, and the interface draws its own frame around the wait
   instead of waiting for the first answer to arrive. Views read `phase` and
   show a skeleton rather than an empty room.

   Same-origin builds resolve this on the first attempt and never see it. */
const WAKE_ATTEMPT_TIMEOUT = 9000
const WAKE_GAP = 1500
const WAKE_GIVE_UP_AFTER = 90000

// `phase` opens at 'ready' on purpose: a machine running its own server is the
// ordinary case, and showing it a boot frame for the length of one ping would be
// a flash on every load. But optimism is not knowledge, and `verified` is the
// difference -- it says a ping has actually answered.
//
// Without it this was a latch nothing could leave: the startup wake returned
// early because the phase already said 'ready', the recovery path in `j` called
// the same function and it returned early too, so `phase` could never become
// 'waking' or 'down'. The boot screen was unreachable code, and a browser with
// no backend -- every phone -- rendered the whole workbench and let each fetch
// fail on its own. That is the "unresponsive" state, and it had nothing to do
// with the backend being slow.
let state = { phase: 'ready', verified: false, since: Date.now(), attempts: 0, error: null }
const watchers = new Set()

function publish(patch) {
  state = { ...state, ...patch }
  for (const fn of watchers) {
    try { fn(state) } catch { /* a bad watcher must not stop the others */ }
  }
}

/** Subscribe to the backend's reachability. Called immediately with the
 *  current state, and returns the unsubscribe. */
export function onServerState(fn) {
  watchers.add(fn)
  fn(state)
  return () => watchers.delete(fn)
}

export const serverState = () => state

async function _probeMobileFallbackOrigin(currentBase, auth) {
  if (!isNativeMobile()) return ''
  const candidates = []
  const tunnel = getCachedTunnelUrl().replace(/\/+$/, '')
  if (tunnel && `${tunnel}/api` !== currentBase) candidates.push(tunnel)
  if (currentBase !== 'http://127.0.0.1:8000/api') candidates.push('http://127.0.0.1:8000')
  for (const origin of candidates) {
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), 800)
    try {
      const res = await fetch(`${origin}/api/ping`, {
        headers: auth,
        signal: stop.signal,
        cache: 'no-store',
      })
      if (res && res.ok && (res.headers.get('content-type') || '').includes('json')) {
        return origin
      }
    } catch {
      // Try next fallback candidate.
    } finally {
      clearTimeout(timer)
    }
  }
  return ''
}

async function ping(timeout) {
  // `/api/ping` on purpose rather than `/api/health`: health surveys every
  // provider, which can itself take seconds and is the wrong thing to make a
  // cold start wait for. Any request wakes the container; the cheapest one
  // should be the one that does it.
  await initializeCredentials()
  if (isNativeMobile()) {
    await getTransportManager?.()?.waitForInitialProbe?.(1800)
  }
  const origin = getApiOrigin()
  const auth = getAuthHeaders()
  if (isNativeMobile() && !origin) {
    const recoveredOrigin = await _probeMobileFallbackOrigin('', auth)
    return Boolean(recoveredOrigin)
  }
  const base = getBase()
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), timeout)
  try {
    const res = await fetch(`${base}/ping`, {
      headers: auth,
      signal: stop.signal,
      cache: 'no-store',
    })
    if (!res.ok) return false
    // A 200 is not enough, and assuming it was is what made a phone unusable.
    //
    // This bundle is served by a static host with an SPA fallback -- every
    // unmatched path returns index.html with a 200 so that deep links work. That
    // rule catches `/api/ping` as happily as `/tasks`, so the ping "succeeded",
    // the backend was marked reachable and verified, and the interface rendered
    // the full workbench against an API that was answering every call with its
    // own home page.
    //
    // So the check is whether this is the API talking, not whether something
    // answered. `/api/ping` returns JSON; a fallback returns HTML.
    const type = res.headers.get('content-type') || ''
    return type.includes('json')
  } catch {
    return Boolean(await _probeMobileFallbackOrigin(base, auth))
  } finally {
    clearTimeout(timer)
  }
}

let wakePromise = null

async function doWakeBackend() {
  // Only a *verified* ready short-circuits. An unverified one is a guess, and
  // the whole point of this call is to find out.
  if (state.phase === 'ready' && state.verified) return true

  // One quiet attempt before saying anything. On a healthy machine this answers
  // in a millisecond and nothing on screen ever moves; announcing 'waking'
  // first would put a boot frame in front of every load to no purpose.
  if (await ping(WAKE_ATTEMPT_TIMEOUT)) {
    publish({ phase: 'ready', verified: true, attempts: 1, error: null })
    return true
  }

  publish({ phase: 'waking', verified: false, since: Date.now(), attempts: 1, error: null })
  const deadline = Date.now() + WAKE_GIVE_UP_AFTER
  for (let attempt = 1; ; attempt += 1) {
    if (await ping(WAKE_ATTEMPT_TIMEOUT)) {
      publish({ phase: 'ready', verified: true, attempts: attempt, error: null })
      return true
    }
    if (Date.now() >= deadline) {
      publish({
        phase: 'down',
        verified: false,
        attempts: attempt,
        error: API_ORIGIN
          ? `No answer from ${API_ORIGIN} after ${Math.round(WAKE_GIVE_UP_AFTER / 1000)}s.`
          : 'No answer from the API. Is `amethyst serve` running?',
      })
      return false
    }
    publish({ attempts: attempt })
    await new Promise((done) => setTimeout(done, WAKE_GAP))
  }
}

/** Keep asking until the backend answers, or until it has had long enough. */
export function wakeBackend() {
  if (!wakePromise) {
    wakePromise = doWakeBackend().finally(() => { wakePromise = null })
  }
  return wakePromise
}

/* DNS, TCP and TLS to the API host, started before the first request needs
   them. Only when the API is somewhere else -- a same-origin build is already
   connected to its own origin, and a preconnect to it would be a wasted hint. */
if (API_ORIGIN && typeof document !== 'undefined') {
  const hint = document.createElement('link')
  hint.rel = 'preconnect'
  hint.href = API_ORIGIN
  hint.crossOrigin = ''
  document.head.appendChild(hint)
}

/** Started here rather than from a component, so the container is already
 *  booting while React is still parsing. */
export const backendReady = typeof window !== 'undefined' ? wakeBackend() : Promise.resolve(true)

let probing = false
async function verifyOrWake() {
  if (probing) return
  probing = true
  try {
    const isAlive = await ping(2000)
    if (!isAlive) {
      const retryAlive = await ping(3000)
      if (!retryAlive) {
        if (state.phase === 'ready') publish({ verified: false })
        wakeBackend()
      }
    }
  } finally {
    probing = false
  }
}

async function reviewedRemoteAction(path, body) {
  const draft = await j(path, json('POST', body))
  const { confirm } = await import('./components/ui/confirmStore.js')
  const actionName = String(draft.action || 'action').replace(/[_-]+/g, ' ').trim()
  const args = draft.arguments && typeof draft.arguments === 'object' ? draft.arguments : null
  const entries = args ? Object.entries(args).filter(([, v]) => v !== undefined && v !== null && v !== '') : []
  const description = entries.length > 0
    ? entries.map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ')
    : `Confirm running “${actionName}” on this PC?`
  const approved = await confirm({
    title: `Review ${actionName}`,
    description,
    confirmLabel: 'Approve action', required: true, danger: true,
  })
  const result = await j(`/remote/actions/${encodeURIComponent(draft.draft_id)}/decision`, json('POST', { approved }))
  if (!result.ok) throw new Error(result.error || 'Action denied')
  return result
}

async function j(url, opts) {
  let res
  try { await initializeCredentials() } catch {}
  if (isNativeMobile()) {
    try { await getTransportManager?.()?.waitForInitialProbe?.(1800) } catch {}
  }
  let origin = getApiOrigin()
  const auth = getAuthHeaders()
  if (isNativeMobile() && !origin) {
    origin = await _probeMobileFallbackOrigin('', auth)
    if (!origin) {
      throw new Error('Not connected to PC')
    }
  }
  let base = origin ? `${origin}/api` : getBase()
  const cleanUrl = url.startsWith('/api/') ? url.slice(4) : (url.startsWith('/') ? url : `/${url}`)
  const requestHeaders = {
    'Content-Type': 'application/json',
    ...(opts?.headers || {}),
    ...auth,
  }
  const hasCallerSignal = Boolean(opts?.signal)
  const isRemoteMobileHost = isNativeMobile() && Boolean(base) && !base.includes('127.0.0.1') && !base.includes('localhost')
  let fallbackController = null
  let fallbackTimer = null
  if (!hasCallerSignal && isRemoteMobileHost) {
    fallbackController = new AbortController()
    const timeoutMs = Number(opts?.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000
    fallbackTimer = setTimeout(() => fallbackController.abort(), timeoutMs)
  }
  try {
    res = await fetch(base + cleanUrl, {
      ...opts,
      signal: hasCallerSignal ? opts.signal : (fallbackController?.signal || undefined),
      headers: requestHeaders,
    })
  } catch (err) {
    const timedOutOnDeadHost = err.name === 'AbortError' && !hasCallerSignal && isRemoteMobileHost
    if (err.name === 'AbortError' && !timedOutOnDeadHost) throw err
    let recovered = false
    const fallbackOrigin = await _probeMobileFallbackOrigin(base, auth)
    if (fallbackOrigin) {
      base = `${fallbackOrigin}/api`
      res = await fetch(base + cleanUrl, {
        ...opts,
        signal: hasCallerSignal ? opts.signal : undefined,
        headers: requestHeaders,
      })
      recovered = true
    }
    if (!recovered) {
      // Only wake the backend if ping explicitly confirms it did not answer.
      verifyOrWake()
      const where = getApiOrigin() || API_ORIGIN || (typeof window !== 'undefined' ? window.location.origin : '')
      throw new Error(`Could not reach ${where} — ${err.message || 'the request failed'}`)
    }
  } finally {
    if (fallbackTimer) clearTimeout(fallbackTimer)
  }
  if (state.phase !== 'ready' || !state.verified) publish({ phase: 'ready', verified: true, error: null })
  if (!res.ok) {
    // A 405 on a path this interface knows about means the endpoint is not in
    // the running server, which in practice means one thing: `amethyst serve` has
    // been up since before the bundle it is serving was built. "405: Method
    // Not Allowed" sends someone looking for a bug in their own request; this
    // says what to actually do about it.
    if (res.status === 405) {
      throw new Error(
        `This server does not have ${opts?.method || 'that'} ${url} — it is running an older`
        + ' build than the interface it is serving. Restart amethyst serve.',
      )
    }
    let detail = res.statusText
    try {
      const body = await res.json()
      detail = body.detail || body.error || detail
    } catch { /* keep statusText */ }
    throw new Error(`${res.status}: ${detail}`)
  }
  return res.json()
}

const json = (method, body) => ({ method, body: body === undefined ? undefined : JSON.stringify(body) })

async function readTurnSse(res, onEvent) {
  if (!res.ok || !res.body) {
    let detail = res.statusText
    try { detail = (await res.json()).detail || detail } catch { /* ignore */ }
    const err = new Error(`${res.status}: ${detail}`)
    err.status = res.status
    throw err
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let done = false
  while (!done) {
    const { value, done: streamDone } = await reader.read()
    done = streamDone
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done })
    let idx
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line.startsWith('data: ')) continue

      let evt = null
      try {
        evt = JSON.parse(line.slice(6))
      } catch {
        /* malformed frame, skip */
        continue
      }

      if (evt) {
        try {
          onEvent(evt)
        } catch (err) {
          console.error('Error processing SSE event:', err, evt)
        }
      }
    }
  }
}

export const api = {
  get: (url) => j(url),
  post: (url, body) => j(url, json('POST', body)),
  patch: (url, body) => j(url, json('PATCH', body)),
  delete: (url, body) => j(url, json('DELETE', body)),

  // Cheap by design: it exists to be the request that wakes a stopped
  // container, so it must not do any work of its own.
  ping: () => j('/ping'),
  health: () => j('/health'),
  nectarlinkStatus: () => j('/nectarlink/status'),
  nectarlinkDevices: () => j('/nectarlink/devices', json('POST', { confirmed: true })),
  nectarlinkPair: () => j('/nectarlink/pairing', json('POST', { confirmed: true })),
  nectarlinkPairingStatus: () => j('/nectarlink/pairing'),
  nectarlinkConfirmPairing: (confirmed, sasCode) => j('/nectarlink/pairing/confirm', json('POST', { confirmed, sas_code: sasCode })),
  nectarlinkCancelPairing: () => j('/nectarlink/pairing', json('DELETE')),
  nectarlinkRing: (deviceId) => j(`/nectarlink/ring?device=${encodeURIComponent(deviceId)}`, json('POST', { confirmed: true })),

  // The native bridge: the host queues, the paired phone executes on its poll.
  phoneStatus: () => j('/phone/status'),
  phoneEnqueue: (deviceId, op, payload = {}) =>
    j('/phone/commands', json('POST', { device_id: deviceId, op, payload })),
  phoneCommand: (commandId) => j(`/phone/commands/${encodeURIComponent(commandId)}`),
  phoneEvents: (deviceId, limit = 100) =>
    j(`/phone/events?limit=${limit}${deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ''}`),
  phoneFiles: () => j('/phone/files'),
  phoneFileUrl: (filename) => `${getBase()}/phone/files/${encodeURIComponent(filename)}`,
  setupStatus: () => j('/setup/status'),
  detectModels: () => j('/setup/detect-models'),
  connectDetected: (body) => j('/setup/connect-detected', json('POST', body)),
  startOpenRouterAuth: (redirectUri) => j('/auth/openrouter/start', json('POST', { redirect_uri: redirectUri })),
  pollOpenRouterAuth: (state) => j(`/auth/openrouter/poll/${encodeURIComponent(state)}`),
  startMicrosoftAuth: (redirectUri, clientId) => j('/auth/microsoft/start', json('POST', { redirect_uri: redirectUri, client_id: clientId })),
  pollMicrosoftAuth: (state) => j(`/auth/microsoft/poll/${encodeURIComponent(state)}`),
  startMicrosoftDeviceAuth: () => j('/auth/microsoft/device/start', json('POST', {})),
  pollMicrosoftDeviceAuth: (deviceCode) => j(`/auth/microsoft/device/poll/${encodeURIComponent(deviceCode)}`),
  microsoftStatus: () => j('/auth/microsoft/status'),
  disconnectMicrosoft: () => j('/auth/microsoft/disconnect', json('POST', {})),
  completeSetup: (body = {}) => j('/setup/complete', json('POST', body)),
  enableKeychainFallback: () => j('/setup/keychain/fallback', json('POST', { consent: true })),
  installUv: () => j('/setup/runtimes/uv/install', json('POST', {})),
  autoConfigureEmbeddings: () => j('/setup/embeddings/auto', json('POST', {})),
  pullOllamaModel: async (model, onProgress, signal) => {
    const base = getApiOrigin() || API_ORIGIN || (typeof window !== 'undefined' ? window.location.origin : '')
    const url = (base ? base.replace(/\/$/, '') : '') + '/api/ollama/pull'
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      signal,
    })
    if (!res.ok) {
      let errText = res.statusText
      try {
        const errJson = await res.json()
        errText = errJson.detail || errJson.error || errText
      } catch {}
      throw new Error(`Ollama pull failed: ${errText}`)
    }
    const reader = res.body?.getReader()
    if (!reader) throw new Error('ReadableStream not supported')
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const parsed = JSON.parse(line.trim())
          if (onProgress) onProgress(parsed)
        } catch {}
      }
    }
    if (buffer.trim()) {
      try {
        const parsed = JSON.parse(buffer.trim())
        if (onProgress) onProgress(parsed)
      } catch {}
    }
    return { ok: true }
  },


  // Providers. `addProvider` is the only call that carries a key, and nothing
  // gives one back: the server stores it in the OS keychain and every response
  // reports whether a key exists, never what it is.
  providers: () => j('/providers'),
  addProvider: (body) => j('/providers', json('POST', body)),
  verifyProvider: (name, body) =>
    j(`/providers/${encodeURIComponent(name)}/verify`, json('POST', body)),
  testModel: (body) => j('/models/test', json('POST', body)),
  removeProvider: (name) => j(`/providers/${encodeURIComponent(name)}`, json('DELETE')),
  deleteProvider: (name) => j(`/providers/${encodeURIComponent(name)}`, json('DELETE')),
  // A fresh liveness check the user asked for, cache ignored. `pingAll` is the
  // one-button version; both update the picker's badge from what came back.
  pingProvider: (name) => j(`/providers/${encodeURIComponent(name)}/ping`, json('POST')),
  pingAll: () => j('/providers/ping-all', json('POST')),
  // Eager warm-up when a provider is selected so first message is instant
  warmupProvider: (provider, model) => j('/providers/warmup', json('POST', { provider, model })),
  // The models this provider's own API lists right now, so the menu offers what
  // the endpoint serves instead of asking the user to retype an id from docs.
  providerModels: (name) => j(`/providers/${encodeURIComponent(name)}/models`),
  // Switch a provider off without losing its entry or its key -- the middle
  // state DELETE cannot express.
  setProviderEnabled: (name, enabled) =>
    j(`/providers/${encodeURIComponent(name)}`, json('PATCH', { enabled })),
  setPrimaryProvider: (name) =>
    j(`/providers/${encodeURIComponent(name)}/primary`, json('POST')),
  reorderProviders: (order) =>
    j('/providers/reorder', json('POST', { order })),
  // Why the router would pick what it picks: each provider's health, how much
  // of its declared minute is left, and the ranked decision with its reasons.
  routing: () => j('/routing'),

  // Tiers: which model does which job. `default` is the go-to model; `fast` is
  // the quick cheap one; `heavy` is the slow careful one.
  settings: () => j('/settings'),
  updateSettings: (patch) => j('/settings', json('PATCH', patch)),

  // The handful of preferences that follow you between devices. The rest of
  // `amethyst.ui.v1` is deliberately per-device: panel width and text size
  // should differ between a laptop and a phone. The server owns the allowlist
  // and refuses anything outside it -- see backend/sync/registry.py.
  preferences: () => j('/preferences'),
  savePreferences: (preferences) => j('/preferences', json('PATCH', { preferences })),

  // Paired devices, approvals, and permissions
  devices: () => j('/devices'),
  pendingDevices: () => j('/devices/pending'),
  approvePending: (requestId, permissions) =>
    j(`/devices/pending/${encodeURIComponent(requestId)}/approve`, json('POST', permissions ? { permissions } : {})),
  rejectPending: (requestId) =>
    j(`/devices/pending/${encodeURIComponent(requestId)}/reject`, json('POST')),
  pairDevice: (name) => j('/devices/pair', json('POST', { name })),
  requestDeviceReconnect: (id) => j(`/devices/${encodeURIComponent(id)}/reconnect-request`, json('POST', {})),
  disconnectDevice: (id) => j(`/devices/${encodeURIComponent(id)}/disconnect`, json('POST', {})),
  revokeDevice: (id) => j(`/devices/${id}`, json('DELETE')),
  updateDevicePermissions: (deviceId, permissions) =>
    j(`/devices/${encodeURIComponent(deviceId)}/permissions`, json('PATCH', { permissions })),
  setAppUrl: (appUrl) => j('/devices/app-url', json('PUT', { app_url: appUrl })),
  // CONTRACT v2 Pairing and Phone-only LLM
  startPairingV2: () => j('/pairing/v2/start', json('POST')),
  pairingV2Status: () => j('/pairing/v2/status'),
  approvePairingV2: (deviceLabel) => j('/pairing/v2/approve', json('POST', { device_label: deviceLabel })),
  denyPairingV2: () => j('/pairing/v2/deny', json('POST')),
  cancelPairingV2: () => j('/pairing/v2/cancel', json('POST')),
  claimPairingCode: (code, deviceLabel, customHost) => {
    const origin = customHost ? (customHost.startsWith('http') ? customHost : `http://${customHost}:8000`) : getApiOrigin()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    return fetch(`${origin}/api/pairing/v2/claim-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, device_label: deviceLabel || 'Mobile Companion' }),
      signal: controller.signal,
    }).then(async (r) => {
      const data = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(data.detail || data.error || 'Failed to claim code')
      return data
    }).finally(() => clearTimeout(timer))
  },
  getPairingCodeStatus: (code, customHost) => {
    const origin = customHost ? (customHost.startsWith('http') ? customHost : `http://${customHost}:8000`) : getApiOrigin()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4000)
    return fetch(`${origin}/api/pairing/v2/claim-code-status?code=${encodeURIComponent(code)}`, {
      signal: controller.signal,
      cache: 'no-store',
    }).then((r) => r.json()).finally(() => clearTimeout(timer))
  },
  revokeDeviceV2: (deviceId) => j(`/pairing/v2/devices/${encodeURIComponent(deviceId)}`, json('DELETE')),
  getPhoneLlmSettings: () => j('/settings/phone-llm'),
  savePhoneLlmSettings: (cfg) => j('/settings/phone-llm', json('POST', cfg)),
  deletePhoneLlmSettings: () => j('/settings/phone-llm', json('DELETE')),
  getPhoneComposioSettings: () => j('/settings/phone-composio'),
  savePhoneComposioSettings: (cfg) => j('/settings/phone-composio', json('POST', cfg)),
  deletePhoneComposioSettings: () => j('/settings/phone-composio', json('DELETE')),
  getPhonePairingSettings: () => j('/settings/phone-pairing'),
  savePhonePairingSettings: (cfg) => j('/settings/phone-pairing', json('POST', cfg)),

  // Remote PC & System Telemetry
  getCredentialsBundle: () => j('/remote/credentials/bundle'),
  remoteStatus: () => j('/remote/status'),
  remoteProcesses: () => j('/remote/processes'),
  remoteKillProcess: (pid, sig = 15) => reviewedRemoteAction('/remote/processes/kill', { pid, signal: sig === 9 ? 'SIGKILL' : 'SIGTERM' }),
  remoteApplications: () => j('/remote/applications'),
  remoteLaunchApp: (target) => reviewedRemoteAction('/remote/applications/launch', { target }),
  remoteCommand: (command, root = false) => reviewedRemoteAction('/remote/command', { command, elevated: root }),

  // Remote Media & Audio
  remoteMedia: (command) => j('/remote/media', json('POST', { command })),
  remoteVolume: (volume) => j('/remote/media/volume', json('POST', { volume })),
  remoteMute: (mute) => j('/remote/media/mute', json('POST', { mute })),
  remoteMediaAction: (action, player = null) =>
    j('/remote/media/action', json('POST', { action, ...(player ? { player } : {}) })),
  remoteSink: (sink) => j('/remote/media/sink', json('POST', { sink })),
  remoteSource: (source) => j('/remote/media/source', json('POST', { source })),
  remoteMicMute: (muted) => j('/remote/media/mic', json('POST', { muted })),
  remoteSeek: (position, player = null) =>
    j('/remote/media/seek', json('POST', { position, ...(player ? { player } : {}) })),

  // Remote Power
  remotePower: (action) => reviewedRemoteAction(`/remote/power/${encodeURIComponent(action)}`, {}),
  remoteWake: () => j('/remote/power/wake'),

  // Remote Input (Mouse, Keyboard, Clipboard)
  remoteMouse: (payload) => j('/remote/input/mouse', json('POST', payload)),
  remoteKeyboard: (payload) => j('/remote/input/keyboard', json('POST', payload)),
  remoteClipboardGet: () => j('/remote/clipboard'),
  remoteClipboardSet: (text) => j('/remote/clipboard', json('POST', { text })),

  // Remote Visuals (Screen & Camera)
  remoteScreenshot: () => j('/remote/screenshot'),
  remoteCameraList: () => j('/remote/camera/list'),
  remoteCameraSnapshot: (device = '') => j(`/remote/camera/snapshot${device ? `?device=${encodeURIComponent(device)}` : ''}`),
  remoteCameraStop: () => j('/remote/camera/stop', json('POST')),
  remoteWebcam: () => j('/remote/webcam'),

  // Remote Files
  remoteFiles: () => j('/remote/files'),
  remoteDeleteFile: (filename) => j(`/remote/files/${encodeURIComponent(filename)}`, json('DELETE')),
  uploadRemoteFile: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    const headers = { ...getAuthHeaders() }
    const res = await fetch(`${getBase()}/remote/files/upload`, {
      method: 'POST',
      headers,
      body: formData,
    })
    if (!res.ok) {
      let detail = res.statusText
      try { detail = (await res.json()).detail || detail } catch {}
      throw new Error(detail || 'Upload failed')
    }
    return res.json()
  },

  activity: (days = 30) => j(`/analytics/activity?days=${days}`),
  usageWindows: () => j('/analytics/usage-windows'),
  confirmationPreferences: () => j('/confirmations/preferences'),
  revokeConfirmationPreference: (opKey) =>
    j('/confirmations/preferences/' + encodeURIComponent(opKey), json('DELETE')),
  clearConfirmationPreferences: () => j('/confirmations/preferences', json('DELETE')),

  tiers: () => j('/tiers'),
  setTier: (tier, provider, model) =>
    j(`/tiers/${encodeURIComponent(tier)}`, json('PUT', { provider, model })),
  clearTier: (tier) => j(`/tiers/${encodeURIComponent(tier)}`, json('DELETE')),

  // Composio
  composioStatus: () => j('/composio/status'),
  saveComposioKey: (apiKey) => j('/composio/key', json('POST', { api_key: apiKey })),
  deleteComposioKey: () => j('/composio/key', json('DELETE')),
  composioToolkits: () => j('/composio/toolkits'),
  toggleComposioToolkit: (toolkit, enabled) =>
    j('/composio/toolkits/toggle', json('POST', { toolkit, enabled })),
  connectComposioToolkit: (slug) =>
    j(`/composio/toolkits/${encodeURIComponent(slug)}/connect`, json('POST')),
  disconnectComposioToolkit: (slug) =>
    j(`/composio/toolkits/${encodeURIComponent(slug)}/disconnect`, json('DELETE')),

  // Connector waits: a turn suspended on an app card mid-conversation
  connectorWaits: () => j('/connector-waits'),
  resolveConnectorWait: (waitId, action) =>
    j(`/connector-waits/${encodeURIComponent(waitId)}`, json('POST', { action })),
  composioConnections: () => j('/composio/connections'),
  composioFallbackStatus: () => j('/composio/fallback/status'),
  switchComposioFallback: (provider, target, reason) =>
    j('/composio/fallback/switch', json('POST', { provider, target, reason })),
  resetComposioFallback: (provider) =>
    j('/composio/fallback/reset', json('POST', { provider })),
  startComposioLogin: () => j('/composio/login/start', json('POST')),
  pollComposioLogin: (sessionId) => j(`/composio/login/poll/${encodeURIComponent(sessionId)}`),

  connectorsCatalog: (search) => j(`/connectors/catalog${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  connectorsConnected: () => j('/connectors/connected'),
  connectorsTools: () => j('/connectors/tools'),
  connectorsStatus: (services) => j(`/connectors${services ? `?services=${encodeURIComponent(services)}` : ''}`),
  connectorsAuthorize: (slug, alias) => j(`/connectors/${encodeURIComponent(slug)}/authorize`, json('POST', alias ? { alias } : {})),
  connectorsDisconnectAccount: (slug, accountId) => j(`/connectors/${encodeURIComponent(slug)}/accounts/${encodeURIComponent(accountId)}`, json('DELETE')),
  connectorsDisconnectService: (slug) => j(`/connectors/${encodeURIComponent(slug)}`, json('DELETE')),
  testConnector: (slug) => j(`/connectors/${encodeURIComponent(slug)}/test`, json('POST', {})),


  // Custom MCP servers (OpenMausBot interface)
  mcpServersList: () => j('/mcp/servers'),
  mcpServerTest: (name) => j(`/mcp/servers/${encodeURIComponent(name)}/test`, json('POST', {})),
  mcpServerToggle: (name, enabled) => j(`/mcp/servers/${encodeURIComponent(name)}`, json('PATCH', { enabled })),
  mcpServerSave: (name, body, isNew = false) => isNew ? j('/mcp/servers', json('POST', { name, ...body })) : j(`/mcp/servers/${encodeURIComponent(name)}`, json('PUT', body)),
  mcpServerDelete: (name) => j(`/mcp/servers/${encodeURIComponent(name)}`, json('DELETE')),
  mcpServersImport: (jsonStr) => j('/mcp/servers/import', json('POST', { json: jsonStr })),


  conversations: (opts = {}) => {
    const q = new URLSearchParams()
    if (opts.archived) q.set('archived', 'true')
    const qs = q.toString()
    return j(`/conversations${qs ? '?' + qs : ''}`)
  },
  storageStats: () => j('/storage/stats'),
  worktrees: () => j('/worktrees'),
  pruneWorktrees: () => j('/worktrees/prune', json('POST', {})),
  configToml: () => j('/config/toml'),
  diagnoseWorkspace: () => j('/workspace/diagnose', json('POST', {})),
  createConversation: (provider, model, title) =>
    j('/conversations', json('POST', { provider, model, title })),
  updateConversation: (id, patch) => j(`/conversations/${id}`, json('PATCH', patch)),
  deleteConversation: (id, archive = false) => j(`/conversations/${id}${archive ? '?archive=true' : ''}`, json('DELETE')),
  deleteAllConversations: () => j('/conversations', json('DELETE')),
  messages: (id) => j(`/conversations/${id}/messages`),

  /* Artifacts. The stream announces them as they are written (`artifact_open`,
     `artifact_delta`, `artifact_done`), so these two are for the other case:
     opening a conversation that produced documents in an earlier session. The
     list is metadata only -- the file is the artifact -- and `artifact` reads
     one back off disk, which is why it can answer with `missing` set. */
  artifacts: (conversationId) => j(`/conversations/${conversationId}/artifacts`),
  artifact: (artifactId) => j(`/artifacts/${encodeURIComponent(artifactId)}`),
  messageArtifact: (conversationId, messageId) =>
    j(`/conversations/${conversationId}/messages/${messageId}/artifact`),
  updateMessageArtifact: (conversationId, messageId, content, changeSummary) =>
    j(`/conversations/${conversationId}/messages/${messageId}/artifact`, json("POST", { content, change_summary: changeSummary })),
  revertMessageArtifact: (conversationId, messageId, version) =>
    j(`/conversations/${conversationId}/messages/${messageId}/artifact/revert`, json("POST", { version })),
  exportDocx: async (markdown, title) => {
    const res = await fetch("/api/export/docx", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markdown, title }),
    })
    if (!res.ok) throw new Error("DOCX export failed")
    return res.blob()
  },
  aiTransform: (textOrObj, action, instruction) => {
    if (typeof textOrObj === 'object' && textOrObj !== null) {
      return j("/ai/transform", json("POST", textOrObj))
    }
    return j("/ai/transform", json("POST", { text: textOrObj, action, instruction }))
  },
  branchConversation: (conversationId, fromMessageId = null, title = null) =>
    j(`/conversations/${conversationId}/branch`, json('POST', { from_message_id: fromMessageId, title })),
  compactConversation: (conversationId) =>
    j(`/conversations/${conversationId}/compact`, json('POST', {})),
  gitStatus: (workspace = '') =>
    j(`/git-status${workspace ? `?workspace=${encodeURIComponent(workspace)}` : ''}`),
  pinMessage: (id, messageId, pinned) =>
    j(`/conversations/${id}/messages/${messageId}/pin`, json('POST', { pinned })),
  // Pinning the conversation, not an answer inside it: what the sidebar's star
  // means, and what its Starred section lists.
  pinConversation: (id, pinned) => j(`/conversations/${id}/pin`, json('POST', { pinned })),
  // How this conversation's last turn ended, according to the server. The
  // interface used to be the only thing that knew: `resumable` arrived on the
  // terminal frame and lived in component state, so a reload lost it and a turn
  // killed with the process left no trace at all. `{}` means no turn yet.
  runState: (id) => j(`/conversations/${id}/run`),

  // Per-model reasoning effort persistence.
  getVariant: (modelId, conversationId) => {
    const params = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : ''
    return j(`/variant/${encodeURIComponent(modelId)}${params}`)
  },
  setVariant: (modelId, effort) =>
    j(`/variant/${encodeURIComponent(modelId)}`, json('PUT', { effort })),

  // `mode` is 'chat' or 'plan'. It is a field rather than a sentence glued to
  // the message: the sentence landed in the transcript and was replayed on
  // every later turn, and the server had no idea the mode existed.
  // Client session signals: coarse, local-derived, allowlisted server-side.
  // IANA tz + locale + desktop/mobile only. No geo, no UA, no hostname.
  turn: async ({ conversationId, message, workspace, mode, attachments, guard, effort, variant, model, depth, goal, onEvent, signal }) => {
    let clientCtx = {}
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || null
      const locale = navigator.language || null
      const coarseMobile = window.matchMedia && window.matchMedia('(pointer: coarse)').matches
      const smallScreen = Math.min(window.innerWidth || 0, window.innerHeight || 0) < 500
      clientCtx = {
        client_tz: tz,
        client_tz_offset: -new Date().getTimezoneOffset(),
        locale,
        device_class: coarseMobile || smallScreen ? 'mobile' : 'desktop',
      }
    } catch { clientCtx = {} }
    let res
    try {
      res = await fetch(`${getBase()}/conversations/${conversationId}/turn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        /* Attachments travel as structured data, not as a line of prose appended
           to the prompt. An image the model is meant to look at cannot be
           described to it as a filesystem path -- that is what produced an issue
           body containing `/home/wayne/.amethyst/attachments/…/Screenshot.png`
           where the screenshot should have been. */
        body: JSON.stringify({
          message,
          workspace,
          mode: mode || 'chat',
          attachments: (attachments || []).map((f) => ({
            path: f.path,
            name: f.name,
            media_type: f.content_type || null,
            bytes: f.bytes ?? null,
          })),
          guard: guard || null,
          effort: effort || null,
          variant: variant || null,
          model: model || null,
          depth: depth || null,
          goal: goal || null,
          ...clientCtx,
        }),
        signal,
      })
    } catch (err) {
      if (err instanceof TypeError) {
        verifyOrWake()
      }
      throw err
    }
    
    await readTurnSse(res, onEvent)
  },

  attachTurnStream: async ({ conversationId, after = 0, onEvent, signal }) => {
    let res
    try {
      res = await fetch(
        `${getBase()}/conversations/${conversationId}/turn/stream?after=${encodeURIComponent(after)}`,
        {
          method: 'GET',
          headers: { ...getAuthHeaders() },
          signal,
        },
      )
    } catch (err) {
      if (err instanceof TypeError) {
        verifyOrWake()
      }
      throw err
    }
    await readTurnSse(res, onEvent)
  },

  // The graceful stop: the loop ends on its own guard frame and the partial
  // answer is kept. Closing the browser's read also ends the turn -- Starlette
  // cancels the streaming task on disconnect -- but through the interruption
  // path, with no guard frame.
  stopTurn: (id) => j(`/conversations/${id}/turn/stop`, json('POST', {})),

  // A turn suspended on a clarifying question. `answerQuestion` is what
  // resumes it; the turn is holding a future on the other end.
  questions: (conversationId) =>
    j(`/questions${conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : ''}`),
  answerQuestion: (id, answers) => j(`/questions/${id}`, json('POST', { answers })),
  // Declining is a real answer to give back to the turn, which is why it is a
  // call of its own rather than an empty `answerQuestion`: an empty list would
  // reach the model as no answer at all, and the turn would stay suspended.
  dismissQuestion: (id) => j(`/questions/${id}/reject`, json('POST', {})),

  confirmations: () => j('/confirmations'),
  decideConfirmation: (id, { allow, remember, scope }) =>
    j(`/confirmations/${id}`, json('POST', { allow, remember, scope })),

  standingApprovals: () => j('/confirmations/preferences'),
  revokeApproval: (operationKey) =>
    j(`/confirmations/preferences/${encodeURIComponent(operationKey)}`, json('DELETE')),

  jobs: (params = '') => j(`/jobs${params}`),
  job: (id) => j(`/jobs/${id}`),
  // `reset_steps` clears the ledger of what already happened, so every step runs
  // again including the ones that sent something. Never the default.
  actOnJob: (id, action, body = {}) => j(`/jobs/${id}/${action}`, json('POST', body)),

  // Cloud Notifier & 24/7 Briefings
  notifierSettings: () => j('/notifier/settings'),
  updateNotifierSettings: (body) => j('/notifier/settings', json('POST', body)),
  testNotifierSend: (body = {}) => j('/notifier/test-send', json('POST', body)),
  runNotifierBriefing: () => j('/notifier/run-briefing', json('POST', {})),

  logs: (limit = 100) => j(`/logs?limit=${limit}`),

  memory: (conversationId, includeRetired = true) => {
    const params = new URLSearchParams()
    if (conversationId) params.set('conversation_id', conversationId)
    if (includeRetired) params.set('include_retired', 'true')
    const qs = params.toString()
    return j(`/memory${qs ? `?${qs}` : ''}`)
  },
  addMemory: (fact, conversationId) =>
    j('/memory', json('POST', { fact, conversation_id: conversationId || null })),
  toggleMemory: (enabled, conversationId) =>
    j('/memory/toggle', json('POST', { enabled, conversation_id: conversationId || null })),
  forgetMemory: (id) => j(`/memory/${id}`, json('DELETE')),
  restoreMemory: (id) => j(`/memory/${id}/restore`, json('POST', {})),
  forgetAllMemories: () => j('/memory', json('DELETE')),

  skills: () => j('/skills'),
  skillCatalogue: (refresh = false) => j(`/skills/catalogue${refresh ? '?refresh=true' : ''}`),
  installSkill: (url, overwrite = false) => j('/skills/install', json('POST', { url, overwrite })),
  createSkill: ({ name, description, instruction, overwrite = false }) =>
    j('/skills/create', json('POST', { name, description, instruction, overwrite })),
  removeSkill: (name) => j(`/skills/${encodeURIComponent(name)}`, json('DELETE')),
  skillArchived: () => j('/skills/archived'),
  skillCurator: () => j('/skills/curator'),
  runSkillCurator: () => j('/skills/curator/run', { method: 'POST' }),
  setSkillState: (name, state) =>
    j(`/skills/${encodeURIComponent(name)}/state`, json('POST', { state })),
  setSkillFlags: (name, flags) =>
    j(`/skills/${encodeURIComponent(name)}/flags`, json('POST', flags)),
  restoreSkill: (name) =>
    j(`/skills/${encodeURIComponent(name)}/restore`, { method: 'POST' }),
  learning: () => j('/learning'),
  saveLearningSettings: (settings) => j('/learning/settings', json('POST', settings)),
  approveLearning: (id) => j(`/learning/proposals/${id}/approve`, { method: 'POST' }),
  rejectLearning: (id) => j(`/learning/proposals/${id}/reject`, { method: 'POST' }),

  tools: () => j('/tools'),
  tasks: ({ bucket = 'all', listId = null, limit = 200 } = {}) =>
    j(listId
      ? `/tasks?list_id=${listId}&limit=${limit}`
      : `/tasks?bucket=${encodeURIComponent(bucket)}&limit=${limit}`),
  taskBuckets: () => j('/tasks/buckets'),
  taskLists: () => j('/task-lists'),
  createTaskList: (name) => j('/task-lists', json('POST', { name })),
  renameTaskList: (id, name) => j(`/task-lists/${id}`, json('PATCH', { name })),
  deleteTaskList: (id) => j(`/task-lists/${id}`, json('DELETE')),
  calendar: (days = 14) => j(`/calendar?days=${days}`),
  syncTasks: () => j('/tasks/sync', json('POST')),

  // Mail. Straight from Gmail rather than through the connector -- the
  // connector answers in prose written for a model, see backend/mail/gmail.py.
  userProfile: () => j('/user/profile'),
  updateUserProfile: (profile) => j('/user/profile', json('POST', profile)),
  updateProfile: (profile) => j('/user/profile', json('POST', profile)),
  mailAccount: () => j('/mail/account'),
  mailThreads: ({ q = 'in:inbox', limit = 25 } = {}) =>
    j(`/mail/threads?q=${encodeURIComponent(q)}&limit=${limit}`),
  mailThread: (id) => j(`/mail/threads/${encodeURIComponent(id)}`),
  mailReply: (id, body) => j(`/mail/threads/${encodeURIComponent(id)}/reply`, json('POST', { body })),
  mailLabels: () => j('/mail/labels'),
  mailModifyLabels: (messageId, patch) =>
    j(`/mail/messages/${encodeURIComponent(messageId)}/labels`, json('POST', patch)),
  createTask: (body) => j('/tasks', json('POST', body)),
  updateTask: (id, patch) => j(`/tasks/${id}`, json('PATCH', patch)),
  deleteTask: (id) => j(`/tasks/${id}`, json('DELETE')),

  // A browser cannot hand the agent a path, so the file is uploaded first and
  // the message carries where it landed. Supports real XHR upload progress.
  upload: (file, onProgress) => {
    const form = new FormData()
    form.append('file', file)
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${getBase()}/attachments`)
      const headers = getAuthHeaders()
      for (const [k, v] of Object.entries(headers)) {
        xhr.setRequestHeader(k, v)
      }
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) {
            onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)))
          }
        }
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100)
          try {
            resolve(JSON.parse(xhr.responseText))
          } catch {
            reject(new Error('Invalid upload response'))
          }
        } else {
          let detail = xhr.statusText
          try {
            detail = JSON.parse(xhr.responseText).detail || detail
          } catch { /* keep statusText */ }
          reject(new Error(`${xhr.status}: ${detail}`))
        }
      }
      xhr.onerror = () => reject(new Error('Network error during upload'))
      xhr.send(form)
    })
  },

  transcribeStatus: () => j('/transcribe/status'),
  transcribe: async (audioBlob, filename = 'voice.webm', language = '') => {
    const form = new FormData()
    form.append('file', audioBlob, filename)
    const qs = language ? `?language=${encodeURIComponent(language)}` : ''
    const res = await fetch(`${getBase()}/transcribe${qs}`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: form,
    })
    if (!res.ok) {
      let detail = res.statusText
      try { detail = (await res.json()).detail || detail } catch { /* keep statusText */ }
      throw new Error(detail || 'Transcription failed')
    }
    return res.json()
  },

  // File Converter & Processing
  converterCapabilities: () => j('/converter/capabilities'),
  converterCatalogTools: () => j('/converter/catalog/tools'),
  converterUpload: async (files, onProgress) => {
    const form = new FormData()
    const fileList = Array.isArray(files) ? files : [files]
    for (const f of fileList) {
      form.append('files', f)
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${getBase()}/converter/upload`)
      const headers = getAuthHeaders()
      for (const [k, v] of Object.entries(headers)) {
        xhr.setRequestHeader(k, v)
      }
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const pct = Math.round((e.loaded / e.total) * 100)
            onProgress(pct, e.loaded, e.total)
          }
        }
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText))
          } catch {
            reject(new Error('Invalid JSON response'))
          }
        } else {
          let detail = xhr.statusText
          try {
            detail = JSON.parse(xhr.responseText).detail || detail
          } catch {}
          reject(new Error(`${xhr.status}: ${detail}`))
        }
      }
      xhr.onerror = () => reject(new Error('Network error during upload'))
      xhr.send(form)
    })
  },
  converterProcess: (payload) => j('/converter/process', json('POST', payload)),
  converterDelete: (fileId) => j(`/converter/files/${encodeURIComponent(fileId)}`, json('DELETE')),
  converterDownloadUrl: (jobId) => appendAuthToken(`${getBase()}/converter/download/${encodeURIComponent(jobId)}`),
  converterPreviewUrl: (jobId) => appendAuthToken(`${getBase()}/converter/preview/${encodeURIComponent(jobId)}`),
  converterThumbnailUrl: (fileId) => appendAuthToken(`${getBase()}/converter/thumbnail/${encodeURIComponent(fileId)}`),
  converterGenerateQR: (payload) => j('/converter/qr', json('POST', payload)),

  skillSearch: (q, conversationId) =>
    j(`/skills/search?q=${encodeURIComponent(q)}${conversationId ? `&conversation_id=${encodeURIComponent(conversationId)}` : ''}`),

  capabilities: (conversationId) =>
    j(`/capabilities${conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : ''}`),
  toggleCapability: (kind, name, enabled, conversationId) =>
    j(`/capabilities/${kind}/${encodeURIComponent(name)}`, json('POST', { enabled, conversation_id: conversationId || null })),
  resetCapability: (kind, name, conversationId) =>
    j(`/capabilities/${kind}/${encodeURIComponent(name)}?${conversationId ? `conversation_id=${encodeURIComponent(conversationId)}` : ''}`, json('DELETE')),

  capabilityProfiles: () => j('/capabilities/profiles'),
  saveCapabilityProfile: (name, conversationId) =>
    j('/capabilities/profiles', json('POST', { name, conversation_id: conversationId || null })),
  applyCapabilityProfile: (name, conversationId) =>
    j(`/capabilities/profiles/${encodeURIComponent(name)}/apply`, json('POST', { conversation_id: conversationId })),
  deleteCapabilityProfile: (name) =>
    j(`/capabilities/profiles/${encodeURIComponent(name)}`, json('DELETE')),

  mcpCatalogue: () => j('/mcp/catalogue'),
  // `accounts` asks each connector who it is signed in as, which can cost a
  // network round trip — so the 3s poll never asks, and the detail panel does.
  mcpServers: (accounts = false) => j(`/mcp/servers${accounts ? '?accounts=true' : ''}`),
  mcpAdd: (body) => j('/mcp/servers', json('POST', body)),
  mcpRemove: (name) => j(`/mcp/servers/${encodeURIComponent(name)}`, json('DELETE')),
  mcpOauthClient: (name, body) =>
    j(`/mcp/servers/${encodeURIComponent(name)}/oauth-client`, json('POST', body)),
  mcpSetEnv: (name, body) => j(`/mcp/servers/${encodeURIComponent(name)}/env`, json('POST', body)),
  mcpSetApiKey: (name, apiKey) =>
    j(`/mcp/servers/${encodeURIComponent(name)}/api-key`, json('POST', { api_key: apiKey })),
  mcpUnsetEnv: (name, key) =>
    j(`/mcp/servers/${encodeURIComponent(name)}/env/${encodeURIComponent(key)}`, json('DELETE')),
  // `force` signs out first, so the provider shows its account chooser rather
  // than silently handing back the session it already has.
  mcpLogin: (name, { force = false, accountHint = null } = {}) =>
    j(`/mcp/servers/${encodeURIComponent(name)}/login`,
      json('POST', { force, account_hint: accountHint })),
  mcpCancelLogin: (name) => j(`/mcp/servers/${encodeURIComponent(name)}/login`, json('DELETE')),
  mcpLogout: (name) => j(`/mcp/servers/${encodeURIComponent(name)}/logout`, json('POST', {})),
  mcpAuthorizations: () => j('/mcp/authorizations'),
  // Start every switched-on connector now, the way the first turn would.
  mcpReconcile: () => j('/mcp/reconcile', json('POST', {})),
  mcpConnect: (name) =>
    j(`/mcp/servers/${encodeURIComponent(name)}/connect`, json('POST', {})),

  // One read for the whole Today page: the day's events, what is owed, what is
  // unread, what was logged, and this morning's briefing. `degraded` names any
  // section that could not be read, so the page says so instead of showing a
  // zero nobody measured.
  today: () => j('/today'),
  todayItems: () => j('/today/items'),
  importTodayConversation: (body) => j('/today/messages/import', json('POST', body)),
  trackTodayItem: (body) => j('/today/items', json('POST', body)),
  updateTodayItem: (id, body) => j(`/today/items/${encodeURIComponent(id)}`, json('PATCH', body)),
  todayMail: (refresh = false) => j(`/today/mail?refresh=${refresh}`),
  todayLocations: (q) => j(`/today/locations?q=${encodeURIComponent(q)}`),
  todayWeather: ({ latitude, longitude }) => j(`/today/weather?latitude=${latitude}&longitude=${longitude}`),

  journal: (kind) => j(`/journal${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`),
  journalEntry: (id) => j(`/journal/${id}`),
  // `force` rewrites an entry that already exists — the Regenerate button.
  generateJournal: (kind, { date = null, force = false } = {}) =>
    j(`/journal/${encodeURIComponent(kind)}/generate?force=${force ? 'true' : 'false'}`
      + (date ? `&entry_date=${encodeURIComponent(date)}` : ''), json('POST')),
  // The check-in answers. Stored before the model runs, so a provider that
  // fails costs the write-up and never what was typed.
  answerJournal: (id, userNotes) => j(`/journal/${id}`, json('PATCH', { user_notes: userNotes })),
  deleteJournal: (id) => j(`/journal/${id}`, json('DELETE')),

  // With `q`, a hybrid search over captured text; without it, the most recent
  // items. Both come back as items rather than passages.
  library: ({ q = '', kind = '', types = '', category = '', tag = '', tags = '', list_id = '', listId = '', order = 'desc', sort = '', status = '', from = '', include_deleted = false, limit = 500, offset = 0, signal } = {}) => {
    const activeListId = list_id || listId
    const activeKind = kind || types
    const activeTag = tag || tags
    return j(`/library?limit=${limit}&offset=${offset}`
      + (q ? `&q=${encodeURIComponent(q)}` : '')
      + (activeKind ? `&kind=${encodeURIComponent(activeKind)}` : '')
      + (category ? `&category=${encodeURIComponent(category)}` : '')
      + (activeTag ? `&tag=${encodeURIComponent(activeTag)}` : '')
      + (activeListId ? `&list_id=${encodeURIComponent(activeListId)}` : '')
      + (order ? `&order=${encodeURIComponent(order)}` : '')
      + (sort ? `&sort=${encodeURIComponent(sort)}` : '')
      + (status ? `&status=${encodeURIComponent(status)}` : '')
      + (from ? `&from=${encodeURIComponent(from)}` : '')
      + (include_deleted ? `&include_deleted=true` : ''), signal ? { signal } : undefined)
  },
  libraryCounts: () => j('/library/counts'),
  libraryResume: () => j('/library/resume'),
  searchLibraryLookup: (type, q, limit = 5) =>
    j(`/library/lookup/search?type=${encodeURIComponent(type)}&q=${encodeURIComponent(q)}&limit=${encodeURIComponent(limit)}`),
  lookupLibraryItem: (type, identifier) =>
    j(`/library/lookup?type=${encodeURIComponent(type)}&id=${encodeURIComponent(identifier)}`),
  libraryDetect: (url) => j('/library/detect', json('POST', { url })),
  libraryBulkDelete: (itemIds) => j('/library/bulk/delete', json('POST', { item_ids: itemIds })),
  libraryBulkRestore: (itemIds) => j('/library/bulk/restore', json('POST', { item_ids: itemIds })),
  libraryBulkCollect: (itemIds, listId) => j('/library/bulk/collect', json('POST', { item_ids: itemIds, list_id: listId })),
  libraryBulkTag: (itemIds, tags) => j('/library/bulk/tag', json('POST', { item_ids: itemIds, tags })),
  libraryTags: () => j('/library/tags'),
  browseLibraryTags: ({ limit = 40, cursor = '', q = '' } = {}) => {
    const params = new URLSearchParams({ limit: String(limit) })
    if (cursor) params.set('cursor', cursor)
    if (q) params.set('q', q)
    return j(`/library/browse/tags?${params.toString()}`)
  },
  browseLibraryCreators: ({ limit = 40, cursor = '', q = '' } = {}) => {
    const params = new URLSearchParams({ limit: String(limit) })
    if (cursor) params.set('cursor', cursor)
    if (q) params.set('q', q)
    return j(`/library/browse/creators?${params.toString()}`)
  },
  browseLibrarySources: ({ limit = 40, cursor = '', q = '' } = {}) => {
    const params = new URLSearchParams({ limit: String(limit) })
    if (cursor) params.set('cursor', cursor)
    if (q) params.set('q', q)
    return j(`/library/browse/sources?${params.toString()}`)
  },
  browseLibraryDates: ({ limit = 40, cursor = '', tz = '' } = {}) => {
    const params = new URLSearchParams({ limit: String(limit) })
    if (cursor) params.set('cursor', cursor)
    if (tz) params.set('tz', tz)
    return j(`/library/browse/dates?${params.toString()}`)
  },
  repairLibrary: (dryRun = false) =>
    j(`/library/repair?dry_run=${Boolean(dryRun)}`, json('POST', { dry_run: Boolean(dryRun) })),
  libraryRenameTag: (oldTag, newTag) => j('/library/tags/rename', json('POST', { old_tag: oldTag, new_tag: newTag })),
  libraryMergeTags: (sourceTags, targetTag) => j('/library/tags/merge', json('POST', { source_tags: sourceTags, target_tag: targetTag })),
  libraryDeleteTag: (tag) => j(`/library/tags/${encodeURIComponent(tag)}`, json('DELETE')),
  libraryJobStatus: (id) => j(`/library/${id}/job-status`),
  retryLibraryItem: (id) => j(`/library/${id}/enrich`, json('POST', {})),
  restoreLibraryItem: (id) => j(`/library/${id}/restore`, json('POST')),
  libraryItem: (id) => j(`/library/${id}`),
  addLibraryItem: (body) => j('/library', json('POST', body)),
  createLibraryItem: (body) => j('/library', json('POST', body)),
  updateLibraryItem: (id, patch) => j(`/library/${id}`, json('PATCH', patch)),
  deleteLibraryItem: (id, opts = {}) => {
    const soft = typeof opts === 'boolean' ? opts : Boolean(opts?.soft)
    return j(`/library/${id}${soft ? '?soft=true' : ''}`, json('DELETE'))
  },
  // Clears the process-wide "that embedder refused" cache first, so starting
  // Ollama and pressing this is enough — no restart.
  reindexLibraryItem: (id) => j(`/library/${id}/reindex`, json('POST')),

  // Voice, values, palette, fonts. The response carries `prompt_block`: the
  // literal text the model will be handed, so the effect is visible.
  brand: () => j('/brand'),
  saveBrand: (body) => j('/brand', json('PUT', body)),

  // Enrichment is the mirror of reindex: "add a provider and press this".
  enrichLibraryItem: (id, body) => j(`/library/${id}/enrich`, json('POST', body || {})),
  librarySettings: () => j('/settings/library'),
  updateLibrarySettings: (patch) => j('/settings/library', json('PATCH', patch)),
  // A route rather than a path: the browser is never handed a filesystem
  // location, and a missing still is a 404 rather than a broken <img>.
  thumbnailUrl: (id, opts = {}) => appendAuthToken(`${getBase()}/library/${id}/thumbnail${opts?.full ? '?size=full' : ''}`),
  slideUrl: (id, index) => appendAuthToken(`${getBase()}/library/${id}/slides/${index}`),
  mediaUrl: (id) => appendAuthToken(`${getBase()}/library/${id}/media`),

  // Export selected library items as a Spotify playlist via the MCP connector.
  exportPlaylist: (itemIds, name = '') =>
    j('/library/export-playlist', json('POST', { item_ids: itemIds, name })),

  // SaveToList Tier 2: arrange items and merge lists
  reorderLibrary: (itemIds) => j('/library/reorder', json('POST', { item_ids: itemIds })),
  mergeLibraryLists: (source, destination, type = 'tag') =>
    j('/library/merge-lists', json('POST', { source, destination, type })),

  // Smart lists and extracted outbound links
  getLibraryLists: () => j('/library/lists'),
  createLibraryList: (body) => j('/library/lists', json('POST', body)),
  updateLibraryList: (id, body) => j(`/library/lists/${id}`, json('PATCH', body)),
  getLibraryListDetail: (id) => j(`/library/lists/${id}`),
  deleteLibraryList: (id) => j(`/library/lists/${id}`, json('DELETE')),
  addLibraryListMember: (listId, body) => j(`/library/lists/${listId}/members`, json('POST', body)),
  removeLibraryListMember: (listId, params = {}) => {
    const q = new URLSearchParams()
    const itemId = params.itemId !== undefined ? params.itemId : params.item_id
    const linkId = params.linkId !== undefined ? params.linkId : params.link_id
    if (itemId !== undefined && itemId !== null) q.set('item_id', itemId)
    if (linkId !== undefined && linkId !== null) q.set('link_id', linkId)
    const qs = q.toString()
    return j(`/library/lists/${listId}/members${qs ? `?${qs}` : ''}`, json('DELETE'))
  },
  autoClusterLibraryLists: () => j('/library/lists/auto-cluster', json('POST')),
  getLibraryLinks: (params = 100) => {
    const q = typeof params === 'object' && params !== null ? new URLSearchParams(params).toString() : `limit=${params}`
    return j(`/library/links${q ? `?${q}` : ''}`)
  },
  backfillLibraryLinks: () => j('/library/links/backfill', json('POST')),

  // Library cloud storage and Google Drive migration
  storageConfig: () => j('/storage/config'),
  updateStorageConfig: (patch) => j('/storage/config', json('PATCH', patch)),
  libraryCloudStorageStatus: () => j('/storage/config'),
  updateLibraryCloudStorage: (patch) => j('/storage/config', json('PATCH', patch)),
  connectComposioApp: (slug) => j(`/connectors/${encodeURIComponent(slug)}/authorize`, json('POST', {})),
  migrationStatus: () => j('/storage/migration/status'),
  startMigration: () => j('/storage/migration/start', json('POST', {})),
  retryMigration: () => j('/storage/migration/retry', json('POST', {})),
  librarySyncDetect: (body) => j('/library/sync/detect-path', json('POST', body || { mode: 'auto' })),
  librarySyncStart: (body) => j('/library/sync/start', json('POST', body || {})),
  librarySyncStatus: () => j('/library/sync/status'),
  librarySyncCancel: () => j('/library/sync/cancel', json('POST', {})),
  libraryKeys: () => j('/library/keys'),
  updateLibraryKeys: (body) => j('/library/keys', json('POST', body)),
  deleteLibraryKey: (keyName) => j(`/library/keys/${encodeURIComponent(keyName)}`, json('DELETE')),
  sweepLibrary: (force = true) => j(`/library/sweep?force=${Boolean(force)}`, json('POST')),
  purgeLibraryMedia: () => j('/library/purge-media', json('POST', {})),

  // Instagram capture. Credentials go one way only — set and delete; the status
  // reports whether each is present, never what it is.
  instagram: () => j('/instagram'),
  saveInstagramCredentials: (body) => j('/instagram/credentials', json('PUT', body)),
  clearInstagramCredentials: () => j('/instagram/credentials', json('DELETE')),
  updateInstagram: (patch) => j('/instagram/settings', json('PATCH', patch)),
  allowInstagramSender: (id) => j(`/instagram/senders/${encodeURIComponent(id)}`, json('POST')),
  denyInstagramSender: (id) => j(`/instagram/senders/${encodeURIComponent(id)}`, json('DELETE')),
  instagramEvents: () => j('/instagram/events'),
  retryInstagramEvent: (id) => j(`/instagram/events/${id}/retry`, json('POST')),

  // Sharing is off until a token exists. The token comes back exactly once,
  // from `rotateShareToken`, and nothing reads it out of the keychain again.
  shareStatus: () => j('/share'),
  rotateShareToken: () => j('/share/token', json('POST')),
  revokeShareToken: () => j('/share/token', json('DELETE')),
  captureShare: (url, token, note = '') =>
    fetch(`${getBase()}/share/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url, note }),
    }).then(async (r) => {
      const data = await r.json().catch(() => ({}))
      if (!r.ok) {
        throw new Error(data.detail || data.message || `HTTP ${r.status}`)
      }
      return data
    }),

  // Spotlight search endpoints (Damon)
  executeLauncherAction: (provider_id, action_id, payload = {}) =>
    j('/launcher/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider_id, action_id, payload }),
    }),
  searchWeb: (q, limit = 8, signal, offset = 0) =>
    j(`/search/web?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`, { signal }),
  searchYouTube: (q, limit = 8, signal, offset = 0, sort = 'relevance') =>
    j(`/search/youtube?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}&sort=${sort}`, { signal }),
  searchImages: (q, limit = 12, signal) =>
    j(`/search/images?q=${encodeURIComponent(q)}&limit=${limit}`, { signal }),
  searchGitHub: (q, limit = 6, signal) =>
    j(`/search/github?q=${encodeURIComponent(q)}&limit=${limit}`, { signal }),
  searchWiki: (q, signal) =>
    j(`/search/wiki?q=${encodeURIComponent(q)}`, { signal }),
  // Which web-search API is set up, and setting one. Write-only for the key
  // itself: the GET says a provider has one, never what it is.
  searchProvider: () => j('/search/provider'),
  setSearchProvider: (nameOrPayload, key, preferred) => {
    const body = typeof nameOrPayload === 'object' && nameOrPayload !== null
      ? nameOrPayload
      : { name: nameOrPayload, key, preferred }
    return j('/search/provider', { method: 'PUT', body: JSON.stringify(body) })
  },
  // The palette passes the article list and wiki card it already shows as
  // the evidence, so an answer never re-searches what is already on screen.
  // `wiki` is only sent when the caller decided it: `null` means "no wiki
  // for this", `undefined` means "you decide".
  searchAnswer: (q, signal, results = null, wiki = undefined) =>
    results
      ? j('/search/answer?q=' + encodeURIComponent(q), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(wiki === undefined ? { results } : { results, wiki }),
          signal,
        })
      : j(`/search/answer?q=${encodeURIComponent(q)}`, { signal }),
}


/** Parse a timestamp the *server* wrote, which is UTC and does not say so.
 *
 *  Every `created_at` and `updated_at` in this schema comes from SQLite's
 *  `datetime('now')`, which is UTC and has no offset on it. JavaScript reads a
 *  bare `YYYY-MM-DD HH:MM:SS` as *local*, so a conversation from a minute ago
 *  showed up hours old -- five and a half of them on the machine this was found
 *  on, and never on the machine of anyone in London, which is why it survived.
 *  A value that already carries an offset is left alone.
 *
 *  This is only for those columns. Task dates -- `due_at`, `reminder_at`,
 *  `scheduled_at`, `completed_at` -- are written with `datetime.now()` and are
 *  genuinely local; putting them through here would break them the other way.
 */
export function serverTime(value) {
  if (!value) return null
  const text = String(value).trim()
  const bare = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(text)
  const d = new Date(bare ? `${text.replace(' ', 'T')}Z` : text)
  return Number.isNaN(d.getTime()) ? null : d
}

export function fmtTime(iso) {
  const d = serverTime(iso)
  if (!d) return iso || ''
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function fmtDate(iso) {
  const d = serverTime(iso)
  if (!d) return iso || ''
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function prettyJSON(value) {
  try {
    return JSON.stringify(typeof value === 'string' ? JSON.parse(value) : value, null, 2)
  } catch {
    return typeof value === 'string' ? value : JSON.stringify(value)
  }
}

/** Copy text, falling back when the Clipboard API is unavailable.
 *
 *  `navigator.clipboard` exists only in a secure context. Loopback counts, but
 *  the moment someone serves this to another machine over plain http it is
 *  gone -- and a copy button that silently does nothing is worse than one that
 *  says it failed. Resolves to whether the text actually made it.
 */
export async function copyText(text) {
  if (!text) return false
  if (isNativeMobile()) {
    try {
      const { Clipboard } = await import('@capacitor/clipboard')
      await Clipboard.write({ string: String(text) })
      return true
    } catch {}
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* denied, or no permission: fall through to the old mechanism */
  }
  try {
    const holder = document.createElement('textarea')
    holder.value = text
    holder.setAttribute('readonly', '')
    holder.style.cssText = 'position:fixed;top:-1000px;opacity:0'
    document.body.appendChild(holder)
    holder.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(holder)
    return ok
  } catch {
    return false
  }
}

/** Open a link from wherever the interface is running.
 *
 *  In a browser tab, `window.open` is the right call. In the frameless
 *  pywebview spotlight it is a silent no-op -- WebKitGTK has no new-window
 *  policy for a frameless window, so a clicked result did nothing at all.
 *  The bridge hands the URL to the OS browser instead, which is where a
 *  link from a floating bar always belonged.
 */
export async function openUrl(url) {
  if (!url) return
  let trimmed = String(url).trim()
  if (!trimmed) return
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && /^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) {
    trimmed = `https://${trimmed}`
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
  } catch {
    return
  }
  if (isNativeMobile()) {
    try {
      const { Browser } = await import('@capacitor/browser')
      await Browser.open({ url: trimmed })
      return
    } catch {}
  }
  if (window.pywebview?.api?.open_external) {
    window.pywebview.api.open_external(trimmed)
    return
  }
  try {
    window.open(trimmed, '_blank', 'noopener')
  } catch {}
}
