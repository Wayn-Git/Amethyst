import { Capacitor } from '@capacitor/core'
import { api, appendAuthToken, copyText, getApiOrigin, getAuthHeaders, getBase } from '../api.js'
import { isNativeMobile, saveIdentity, storedIdentity } from '../lib/credentials.js'
import { isNativePhone, startRelay, stopRelay } from '../lib/phone/native.js'
import {
  ensureLinkTunnel,
  getCachedTunnelUrl,
  getDeviceLinkEndpointId,
  getSavedPcEndpointId,
  setSavedPcEndpointId,
  stopLinkTunnel,
} from '../lib/phone/link.js'
import { safeStorage } from '../lib/storage.js'
import { getTransportManager } from '../lib/sync/transportManager.js'
import { clearBundle, getBundle, saveBundle } from './bundle.js'
import { chatWithLlm } from './llmClient.js'
import { decodeAndValidateQr, getDeviceLabel, pairDevice, resolveDeviceLabel } from './pairingClient.js'
import { getSecureKey, removeSecureKey, setSecureKey } from './secureStorage.js'

function getNativePhone() {
  if (typeof window === 'undefined') return null
  return window.Capacitor?.Plugins?.NativePhone || null
}

export function isLiveBackendAvailable() {
  const origin = getApiOrigin()
  const id = storedIdentity()
  if (id?.token && (id?.hostUrl || origin)) return true
  if (!isNativeMobile() && typeof window !== 'undefined') return true
  return false
}

const MANUAL_DISCONNECT_KEY = 'amethyst.manual_disconnect'
let _manualDisconnect = false
try {
  _manualDisconnect = safeStorage.getItem(MANUAL_DISCONNECT_KEY) === '1'
} catch {}

export function isManuallyDisconnected() {
  if (_manualDisconnect) return true
  try {
    if (safeStorage.getItem(MANUAL_DISCONNECT_KEY) === '1') {
      _manualDisconnect = true
      return true
    }
  } catch {}
  return false
}

export function setManualDisconnect(disconnected) {
  _manualDisconnect = Boolean(disconnected)
  try {
    if (_manualDisconnect) {
      safeStorage.setItem(MANUAL_DISCONNECT_KEY, '1')
    } else {
      safeStorage.removeItem(MANUAL_DISCONNECT_KEY)
    }
  } catch {}
}

function teardownRemoteSocket({ sendDisconnect = false } = {}) {
  if (_wsReconnectTimer) {
    clearTimeout(_wsReconnectTimer)
    _wsReconnectTimer = null
  }
  if (_wsPingTimer) {
    clearInterval(_wsPingTimer)
    _wsPingTimer = null
  }
  clearPongWatchdog()
  const ws = _remoteWs
  _remoteWs = null
  if (ws) {
    ws.onclose = null
    ws.onerror = null
    ws.onmessage = null
    if (sendDisconnect && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'client_disconnect' })) } catch {}
    }
    try { ws.close(1000, 'manual_disconnect') } catch {}
  }
}

export async function pollReconnectRequest() {
  const id = storedIdentity()
  const token = id?.token || ''
  if (!token) return null
  let storedHosts = []
  let lastHosts = []
  try {
    const raw = JSON.parse(safeStorage.getItem('amethyst.pc_hosts') || '[]')
    if (Array.isArray(raw)) storedHosts = raw
  } catch {}
  try {
    const raw = JSON.parse(safeStorage.getItem('amethyst.last_pc_hosts') || '[]')
    if (Array.isArray(raw)) lastHosts = raw
  } catch {}
  const origins = Array.from(
    new Set(
      [
        getApiOrigin(),
        safeStorage.getItem('amethyst.pc_host'),
        id?.hostUrl,
        ...(Array.isArray(id?.hosts) ? id.hosts : []),
        ...storedHosts,
        ...lastHosts,
        getCachedTunnelUrl(),
      ]
        .map((u) => String(u || '').trim().replace(/\/+$/, ''))
        .filter((u) => Boolean(u) && (!isNativeMobile() || !u.includes('127.0.0.1')))
    )
  )
  if (origins.length === 0) return null
  try {
    return await Promise.any(
      origins.map(async (origin) => {
        const c = new AbortController()
        const t = setTimeout(() => c.abort(), 900)
        try {
          const r = await fetch(`${origin}/api/remote/reconnect-pending`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: c.signal,
            cache: 'no-store',
          })
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          const data = await r.json().catch(() => null)
          if (data?.pending && data?.request_id) {
            return { ...data, origin }
          }
          throw new Error('No pending reconnect')
        } finally {
          clearTimeout(t)
        }
      })
    )
  } catch {
    return null
  }
}

export async function respondReconnectRequest(requestId, approved, origin = '') {
  const id = storedIdentity()
  const token = id?.token || ''
  const targetOrigin = String(origin || getApiOrigin() || safeStorage.getItem('amethyst.pc_host') || id?.hostUrl || '').trim().replace(/\/+$/, '')
  if (!token || !targetOrigin) return false
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), 2000)
  try {
    const r = await fetch(`${targetOrigin}/api/remote/reconnect-response`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ request_id: requestId || '', approved: Boolean(approved) }),
      signal: c.signal,
    })
    return r.ok
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

export async function disconnectFromPc() {
  setManualDisconnect(true)
  const tm = getTransportManager?.()
  const tmHost = tm?.getState?.()?.hostUrl || ''
  tm?.stopAutoProbe?.()
  const online = typeof navigator !== 'undefined' ? Boolean(navigator.onLine) : false
  tm?.forcePath?.(online ? 'standalone' : 'offline')

  const id = storedIdentity()
  const token = id?.token || ''
  const candidateOrigins = Array.from(
    new Set(
      [
        getApiOrigin(),
        tmHost,
        safeStorage.getItem('amethyst.pc_host'),
        id?.hostUrl,
        ...(Array.isArray(id?.hosts) ? id.hosts : []),
        getCachedTunnelUrl(),
      ]
        .map((u) => String(u || '').trim().replace(/\/+$/, ''))
        .filter(Boolean)
    )
  )
  if (token && candidateOrigins.length > 0) {
    await Promise.any(
      candidateOrigins.map(async (origin) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 1500)
        try {
          const res = await fetch(`${origin}/api/remote/disconnect`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: '{}',
            signal: controller.signal,
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return true
        } finally {
          clearTimeout(timer)
        }
      })
    ).catch(() => {})
  }
  teardownRemoteSocket({ sendDisconnect: true })
  await stopRelay({ clearConfig: false }).catch(() => {})
  await stopLinkTunnel().catch(() => {})
}

export async function ensureNativePhoneRelayRunning({ activeHost = '' } = {}) {
  if (!isNativePhone()) return { started: false }
  if (isManuallyDisconnected()) return { started: false, reason: 'manual-disconnect' }
  const id = storedIdentity()
  let pcEndpointId = id?.linkEndpointId || getSavedPcEndpointId()
  if (!pcEndpointId) {
    await registerDeviceLinkEndpoint().catch(() => {})
    pcEndpointId = storedIdentity()?.linkEndpointId || getSavedPcEndpointId()
  } else {
    registerDeviceLinkEndpoint().catch(() => {})
  }
  let tunnelUrl = ''
  if (pcEndpointId) {
    const tunnelRes = await ensureLinkTunnel(pcEndpointId).catch(() => null)
    tunnelUrl = String(tunnelRes?.tunnelUrl || getCachedTunnelUrl() || '').replace(/\/+$/, '')
  }
  const hostUrl = (activeHost || id?.hostUrl || getApiOrigin() || tunnelUrl || '').replace(/\/+$/, '')
  const token = id?.token || ''
  if ((!hostUrl && !tunnelUrl) || !token) return { started: false }
  return startRelay({ activeHost: hostUrl || tunnelUrl, tunnelUrl }).catch(() => ({ started: false }))
}

let _linkRegisteredForSession = false
export async function registerDeviceLinkEndpoint() {
  if (_linkRegisteredForSession) return true
  const ep = await getDeviceLinkEndpointId()
  if (!ep) return false
  const res = await api.post('/remote/link/register', { endpoint_id: ep }).catch(() => null)
  if (res?.ok) {
    _linkRegisteredForSession = true
    if (res.endpoint_id) {
      setSavedPcEndpointId(res.endpoint_id)
      const held = storedIdentity()
      if (held && held.linkEndpointId !== res.endpoint_id) {
        await saveIdentity({ ...held, linkEndpointId: res.endpoint_id }).catch(() => {})
      }
    }
    return true
  }
  return false
}

export function isPairedWithPc() {
  const id = storedIdentity()
  return Boolean(id?.deviceId && id?.token)
}

export function normalizeQrOrUri(raw) {
  const text = String(raw || '').trim()
  if (text.startsWith('nectarlink://')) {
    const err = new Error('NectarLink links are not supported. Use the Amethyst PC Settings QR code or 6-digit pairing code.')
    err.code = 'UNSUPPORTED_QR'
    throw err
  }
  if (text.startsWith('amethyst-link://pair')) {
    const url = new URL(text)
    const v = url.searchParams.get('v') || ''
    const id = url.searchParams.get('id') || ''
    const secret = url.searchParams.get('s') || ''
    const name = url.searchParams.get('n') || ''
    if (v !== '0' || !id || !secret) {
      const err = new Error('Invalid Amethyst Link pairing code.')
      err.code = 'BAD_SCAN'
      throw err
    }
    return { kind: 'amethyst-link-uri', raw: text, id, secret, name }
  }
  if (text.startsWith('amethyst://pair')) {
    const url = new URL(text)
    const id = url.searchParams.get('id') || ''
    const secret = url.searchParams.get('s') || ''
    const addrs = (url.searchParams.get('a') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (!id || !secret) {
      const err = new Error('Invalid pairing link.')
      err.code = 'BAD_SCAN'
      throw err
    }
    return { kind: 'amethyst-uri', raw: text, id, secret, addrs }
  }
  return { kind: 'contract-v2', payload: decodeAndValidateQr(text) }
}

export async function importBundleSecrets(bundle) {
  if (!bundle || typeof bundle !== 'object') return
  const providers = Array.isArray(bundle.llm?.providers) ? bundle.llm.providers : []
  for (const item of providers) {
    const name = String(item?.provider || '').toLowerCase()
    const key = String(item?.api_key || '').trim()
    if (key) {
      if (name === 'google' || name === 'gemini') {
        await setSecureKey('GEMINI_API_KEY', key)
      } else if (name) {
        await setSecureKey(`PROVIDER_${name.toUpperCase()}_KEY`, key)
      }
    }
    if (item?.base_url && name) {
      await setSecureKey(`PROVIDER_${name.toUpperCase()}_URL`, String(item.base_url))
    }
  }
  if (bundle.llm?.api_key) {
    const defName = String(bundle.llm.provider || '').toLowerCase()
    if (defName === 'google' || defName === 'gemini') {
      await setSecureKey('GEMINI_API_KEY', String(bundle.llm.api_key))
    } else if (defName) {
      await setSecureKey(`PROVIDER_${defName.toUpperCase()}_KEY`, String(bundle.llm.api_key))
    }
  }
  if (bundle.composio?.api_key) {
    await setSecureKey('COMPOSIO_API_KEY', String(bundle.composio.api_key))
    await setSecureKey('SPIKE_DRIVE_FOLDER', bundle.drive?.root_folder_id || 'amethyst-library')
  }
  const hosts = Array.isArray(bundle.hosts) ? bundle.hosts : []
  const port = bundle.api_port || 8000
  const hostUrls = Array.from(
    new Set(
      hosts
        .filter(Boolean)
        .map((h) => (String(h).startsWith('http') ? String(h).replace(/\/+$/, '') : `http://${h}:${port}`))
        .sort((a, b) => (a.includes('127.0.0.1') ? 1 : 0) - (b.includes('127.0.0.1') ? 1 : 0))
    )
  )
  if (hostUrls[0]) {
    safeStorage.setItem('amethyst.pc_host', hostUrls[0])
    safeStorage.setItem('amethyst.pc_hosts', JSON.stringify(hostUrls))
    safeStorage.setItem('amethyst.last_pc_hosts', JSON.stringify(hostUrls))
  }
  if (bundle.link?.endpoint_id) {
    setSavedPcEndpointId(bundle.link.endpoint_id)
    await ensureLinkTunnel(bundle.link.endpoint_id).catch(() => {})
  }
  await registerDeviceLinkEndpoint().catch(() => {})
}

export async function pairFromQrCode(rawCode, { onStatusChange } = {}) {
  const decoded = normalizeQrOrUri(rawCode)
  if (decoded.kind === 'amethyst-uri') {
    throw Object.assign(
      new Error('Use the Amethyst PC Settings QR code or 6-digit pairing code to pair over LAN.'),
      { code: 'UNSUPPORTED_QR' },
    )
  }
  const deviceLabel = await resolveDeviceLabel()
  const bundle = await pairDevice({
    qrPayload: decoded.payload,
    deviceLabel,
    onStatusChange,
  })
  setManualDisconnect(false)
  const quickHost = storedIdentity()?.hostUrl || safeStorage.getItem('amethyst.pc_host') || ''
  startRelay({ activeHost: quickHost, skipTunnel: true }).catch(() => {})
  importBundleSecrets(bundle)
    .then(() => ensureNativePhoneRelayRunning({ activeHost: quickHost }))
    .catch(() => {})
  return bundle
}

export async function pairFromCode(rawCode, { customHost = '', onStatusChange, signal } = {}) {
  const clean = String(rawCode || '').replace(/\D/g, '')
  if (clean.length !== 6) {
    throw new Error('Enter a 6-digit pairing code from your PC.')
  }
  onStatusChange?.('connecting')
  let resolvedHost = String(customHost || '').trim().replace(/\/+$/, '')
  if (resolvedHost && !/^https?:\/\//i.test(resolvedHost)) {
    resolvedHost = resolvedHost.includes(':') ? `http://${resolvedHost}` : `http://${resolvedHost}:8000`
  }
  if (!resolvedHost) {
    const id = storedIdentity()
    let storedHosts = []
    let lastHosts = []
    try {
      const raw = JSON.parse(safeStorage.getItem('amethyst.pc_hosts') || '[]')
      if (Array.isArray(raw)) storedHosts = raw
    } catch {}
    try {
      const raw = JSON.parse(safeStorage.getItem('amethyst.last_pc_hosts') || '[]')
      if (Array.isArray(raw)) lastHosts = raw
    } catch {}
    const tunnelUrl = getCachedTunnelUrl?.() || ''
    const candidates = Array.from(
      new Set(
        [
          safeStorage.getItem('amethyst.pc_host'),
          id?.hostUrl,
          ...(Array.isArray(id?.hosts) ? id.hosts : []),
          ...storedHosts,
          ...lastHosts,
          tunnelUrl,
          'http://127.0.0.1:8000',
        ]
          .map((u) => String(u || '').trim().replace(/\/+$/, ''))
          .filter(Boolean)
          .map((u) => (/^https?:\/\//i.test(u) ? u : `http://${u}:8000`))
      )
    )
    if (candidates.length > 0) {
      try {
        resolvedHost = await Promise.any(
          candidates.map(async (origin) => {
            const c = new AbortController()
            const t = setTimeout(() => c.abort(), 900)
            try {
              const r = await fetch(`${origin}/api/pairing/v2/status`, { signal: c.signal, cache: 'no-store' })
              if (!r.ok) throw new Error(`HTTP ${r.status}`)
              const st = await r.json().catch(() => null)
              if (st?.status === 'waiting_for_phone' || st?.status === 'pending_approval') return origin
              throw new Error('No active pairing window')
            } finally {
              clearTimeout(t)
            }
          })
        )
      } catch {
        try {
          const disc = await executeNativePhoneOp('network.discoverPc', { port: 8000 })
          if (disc?.ok && disc?.host) resolvedHost = disc.host
        } catch {}
      }
    } else {
      try {
        const disc = await executeNativePhoneOp('network.discoverPc', { port: 8000 })
        if (disc?.ok && disc?.host) resolvedHost = disc.host
      } catch {}
    }
  }
  if (!resolvedHost && isNativeMobile()) {
    throw new Error('Could not find your PC on Wi-Fi. Enter your PC IP (e.g. 192.168.1.5) or scan the QR code.')
  }
  const deviceLabel = await resolveDeviceLabel()
  const claim = await api.claimPairingCode(clean, deviceLabel, resolvedHost || undefined)
  if (claim?.status !== 'waiting_approval' && !claim?.ok) {
    throw new Error(claim?.error || 'Could not claim pairing code.')
  }
  try {
    if (resolvedHost && !resolvedHost.includes('127.0.0.1')) {
      safeStorage.setItem('amethyst.pc_host', resolvedHost)
    }
  } catch {}
  onStatusChange?.('waiting_approval')

  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      throw new Error('Pairing cancelled')
    }
    const status = await api.getPairingCodeStatus(clean, resolvedHost || undefined)
    if (status?.status === 'approved' && status?.bundle) {
      const bundle = status.bundle
      await saveBundle(bundle)
      const matchedHost = bundle.hosts?.find((h) => h && h !== '127.0.0.1') || resolvedHost || customHost || bundle.hosts?.[0] || ''
      const apiPort = bundle.api_port || 8000
      const hostUrl = matchedHost
        ? (matchedHost.startsWith('http') ? matchedHost : `http://${matchedHost}:${apiPort}`)
        : ''
      const allHosts = Array.from(
        new Set(
          [resolvedHost, matchedHost, ...(Array.isArray(bundle.hosts) ? bundle.hosts : [])]
            .filter(Boolean)
            .map((h) => (String(h).startsWith('http') ? String(h).replace(/\/+$/, '') : `http://${h}:${apiPort}`))
        )
      )
      try {
        safeStorage.setItem('amethyst.last_pc_hosts', JSON.stringify(allHosts))
        if (hostUrl) safeStorage.setItem('amethyst.pc_host', hostUrl)
      } catch {}
      await saveIdentity({
        deviceId: bundle.device_id,
        token: bundle.token,
        hostUrl,
        hosts: allHosts,
        name: deviceLabel,
        permissions: { library: true, agent: true, terminal: true, pc: true },
      })
      setManualDisconnect(false)
      startRelay({ activeHost: hostUrl, skipTunnel: true }).catch(() => {})
      importBundleSecrets(bundle)
        .then(() => ensureNativePhoneRelayRunning({ activeHost: hostUrl }))
        .catch(() => {})
      return bundle
    }
    if (status?.status === 'denied') {
      throw Object.assign(new Error('Pairing was denied on your PC.'), { code: 'DENIED' })
    }
    if (status?.status === 'expired' || status?.status === 'invalid') {
      throw new Error('Pairing code expired or invalid. Generate a new code on your PC.')
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('Approval timed out on your PC.')
}

export async function syncProviderToBackend({ provider, model, apiKey, userId }) {
  if (!isLiveBackendAvailable()) return { ok: false, skipped: true }
  try {
    if (provider === 'composio') {
      await api.savePhoneComposioSettings({
        api_key: apiKey,
        user_id: userId || 'default',
      })
      return { ok: true }
    }
    await api.savePhoneLlmSettings({ provider, model: model || '', api_key: apiKey })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err?.message || 'Backend sync failed' }
  }
}

export async function getNativeCapabilities() {
  const plugin = getNativePhone()
  if (!plugin || !Capacitor.isNativePlatform()) {
    return { native: false }
  }
  try {
    return await plugin.getCapabilities()
  } catch {
    return { native: true }
  }
}

export async function openNativePermissionSettings(which) {
  const plugin = getNativePhone()
  if (!plugin || !Capacitor.isNativePlatform()) return false
  try {
    await plugin.openPermission({ which })
    return true
  } catch {
    return false
  }
}

export async function requestFeaturePermissions(which = 'all', reason = '') {
  const plugin = getNativePhone()
  if (!plugin || !Capacitor.isNativePlatform()) return { ok: false, native: false }
  try {
    return await plugin.requestFeaturePermissions({ which, reason })
  } catch {
    return { ok: false }
  }
}

export async function executeNativePhoneOp(op, payload = {}) {
  const plugin = getNativePhone()
  if (!plugin || !Capacitor.isNativePlatform()) return null
  return plugin.execute({ op, payload })
}

export async function updateNativePanelNotification(payload = {}) {
  const plugin = getNativePhone()
  if (!plugin || !Capacitor.isNativePlatform() || typeof plugin.updatePanelNotification !== 'function') {
    return null
  }
  try {
    return await plugin.updatePanelNotification(payload)
  } catch {
    return null
  }
}

export async function consumePendingNativeRoute() {
  const plugin = getNativePhone()
  if (!plugin || !Capacitor.isNativePlatform() || typeof plugin.consumePendingRoute !== 'function') {
    return ''
  }
  try {
    const res = await plugin.consumePendingRoute()
    return typeof res?.path === 'string' ? res.path : ''
  } catch {
    return ''
  }
}

export async function shareContentNative({ title = '', text = '', url = '' } = {}) {
  const cleanTitle = String(title || '').trim()
  const cleanText = String(text || '').trim()
  const cleanUrl = String(url || '').trim()
  try {
    const res = await executeNativePhoneOp('system.share', { title: cleanTitle, text: cleanText, url: cleanUrl })
    if (res?.ok) return 'shared'
  } catch {}
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(cleanText ? { text: cleanText } : {}),
        ...(cleanUrl ? { url: cleanUrl } : {}),
      })
      return 'shared'
    }
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancelled'
  }
  const copyPayload = cleanUrl || [cleanTitle, cleanText].filter(Boolean).join('\n')
  if (!copyPayload) return 'empty'
  try {
    await executeNativePhoneOp('clipboard.set', { text: copyPayload })
  } catch {}
  try {
    await copyText(copyPayload)
  } catch {}
  return 'copied'
}

export async function probeBackendHealth() {
  const tm = getTransportManager?.()
  const path = tm ? await tm.probe() : 'offline'
  const tmState = tm?.getState?.() || { path, latency: -1, hostUrl: '' }
  let pingOk = false
  let status = null
  let capabilities = null
  try {
    const ping = await api.ping()
    pingOk = Boolean(ping?.ok)
  } catch {
    pingOk = false
  }
  if (pingOk && isPairedWithPc()) {
    const [stRes, capRes] = await Promise.allSettled([
      api.remoteStatus(),
      api.get('/remote/capabilities'),
    ])
    if (stRes.status === 'fulfilled') status = stRes.value
    if (capRes.status === 'fulfilled') capabilities = capRes.value
  }
  const nativeCaps = await getNativeCapabilities()
  return {
    transport: tmState.path,
    latencyMs: tmState.latency,
    hostUrl: tmState.hostUrl || getApiOrigin(),
    pingOk,
    status,
    capabilities,
    nativeCaps,
  }
}

export async function unpairFromBackend() {
  setManualDisconnect(true)
  teardownRemoteSocket({ sendDisconnect: true })
  getTransportManager?.()?.stopAutoProbe?.()
  const id = storedIdentity()
  const b = await getBundle()
  const token = id?.token || b?.token || ''
  const candidateOrigins = Array.from(
    new Set(
      [
        getApiOrigin(),
        safeStorage.getItem('amethyst.pc_host'),
        id?.hostUrl,
        ...(Array.isArray(id?.hosts) ? id.hosts : []),
        getCachedTunnelUrl(),
      ]
        .map((u) => String(u || '').trim().replace(/\/+$/, ''))
        .filter(Boolean)
    )
  )

  if (token && candidateOrigins.length > 0) {
    await Promise.any(
      candidateOrigins.map(async (origin) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 2500)
        try {
          const res = await fetch(`${origin}/api/remote/revoke`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: '{}',
            signal: controller.signal,
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return true
        } finally {
          clearTimeout(timer)
        }
      })
    ).catch(() => {})
  } else if (isPairedWithPc()) {
    await api.post('/remote/revoke', {}).catch(() => {})
  }

  if (b?.device_id) {
    await api.revokeDeviceV2(b.device_id).catch(() => {})
  }
  await stopRelay({ clearConfig: true }).catch(() => {})
  await stopLinkTunnel().catch(() => {})
  setSavedPcEndpointId('')
  _linkRegisteredForSession = false
  await clearBundle()
  const { forget } = await import('../lib/sync/client.js')
  await forget()
  safeStorage.removeItem('amethyst.pc_host')
  safeStorage.removeItem('amethyst.pc_hosts')
  safeStorage.removeItem('amethyst.last_pc_hosts')
  safeStorage.removeItem('amethyst.onboarding_seen')
  setManualDisconnect(false)
  await removeSecureKey('GEMINI_API_KEY').catch(() => {})
  await removeSecureKey('COMPOSIO_API_KEY').catch(() => {})
}

export function buildWsUrl(path = '/api/remote/ws') {
  const origin = getApiOrigin() || (typeof window !== 'undefined' ? window.location.origin : '')
  if (!origin) return ''
  const wsOrigin = origin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:')
  const headers = getAuthHeaders()
  const bearer = headers.Authorization ? headers.Authorization.replace(/^Bearer\s+/i, '') : ''
  const params = new URLSearchParams({ client: 'amethyst-link-v2' })
  if (bearer) params.set('token', bearer)
  return `${wsOrigin}${path}?${params.toString()}`
}

function resolveRemoteArtUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('/api/')) {
    const origin = getApiOrigin() || ''
    return appendAuthToken(`${origin}${trimmed}`)
  }
  const origin = getApiOrigin() || ''
  if (origin && trimmed.startsWith(origin)) {
    return appendAuthToken(trimmed)
  }
  return trimmed
}

function normalizeAudioSource(s) {
  if (!s || typeof s !== 'object') return null
  return {
    id: String(s.id ?? s.name ?? ''),
    name: s.name || '',
    displayName: s.display_name || s.displayName || s.description || s.name || 'Microphone',
    description: s.description || s.display_name || s.displayName || s.name || 'Microphone',
    driver: s.driver || '',
    muted: Boolean(s.muted),
    isDefault: Boolean(s.is_default ?? s.isDefault),
  }
}

export function normalizeMediaPayload(m) {
  if (!m || typeof m !== 'object') return null
  const playersRaw = Array.isArray(m.players) ? m.players : []
  const players = playersRaw.map((p) => ({
    playerId: p.player_id || p.active_player || '',
    activePlayer: p.active_player || '',
    appName: p.app_name || p.active_player || 'Media',
    appIcon: p.app_icon || '',
    pageUrl: p.page_url || '',
    siteDomain: p.site_domain || '',
    siteName: p.site_name || '',
    siteIconUrl: resolveRemoteArtUrl(p.site_icon_url),
    sessionLabel: p.session_label || p.app_name || p.active_player || 'Media',
    title: p.title || 'Nothing playing',
    artist: p.artist || (Array.isArray(p.artists) ? p.artists.join(', ') : '') || p.app_name || 'PC audio',
    album: p.album || '',
    playing: String(p.status || '').toLowerCase() === 'playing',
    status: p.status || 'Stopped',
    artworkUrl: resolveRemoteArtUrl(p.remote_artwork_url || p.artwork_url),
    duration: typeof p.duration === 'number' ? p.duration : null,
    position: typeof p.position === 'number' ? p.position : 0,
    positionTs: typeof p.position_ts === 'number' ? p.position_ts : Date.now() / 1000,
    canSeek: Boolean(p.can_seek),
    controls: p.controls || {},
  }))
  const np = m.now_playing || m
  const activeId = m.player_id || np.player_id || ''
  const matched = players.find((p) => p.playerId === activeId) || players[0] || null
  const out = {}
  if (typeof m.volume === 'number') out.volume = Math.max(0, Math.min(100, Math.round(m.volume)))
  if (typeof m.muted === 'boolean') out.muted = m.muted
  if (typeof m.mic_muted === 'boolean') out.micMuted = m.mic_muted
  if (m.default_sink) {
    out.defaultSink = {
      id: m.default_sink.id || m.default_sink.name || '',
      name: m.default_sink.name || '',
      description: m.default_sink.description || m.default_sink.display_name || m.default_sink.name || 'Default output',
    }
  }
  if (Array.isArray(m.sinks)) {
    out.sinks = m.sinks.map((s) => ({
      id: s.id || s.name,
      name: s.name,
      description: s.description || s.display_name || s.name,
      isDefault: Boolean(s.is_default),
    }))
  }
  if (m.default_source) {
    out.defaultSource = normalizeAudioSource(m.default_source)
  }
  if (Array.isArray(m.sources)) {
    out.sources = m.sources.map(normalizeAudioSource)
  }
  if (Array.isArray(m.source_outputs)) {
    out.sourceOutputs = m.source_outputs.map((o) => ({
      id: String(o.id ?? ''),
      sourceId: String(o.source_id ?? ''),
      sourceName: o.source_name || '',
      sourceDisplayName: o.source_display_name || o.source_name || '',
      appName: o.app_name || 'App',
      appIcon: o.app_icon || '',
      title: o.title || '',
      muted: Boolean(o.muted),
      corked: Boolean(o.corked),
      volume: typeof o.volume === 'number' ? o.volume : null,
    }))
  }
  out.media = {
    title: matched?.title || np.title || 'Nothing playing',
    artist: matched?.artist || np.artist || (np.player ? String(np.player) : 'PC audio'),
    album: matched?.album || np.album || '',
    playing: matched ? matched.playing : String(m.status || '').toLowerCase() === 'playing',
    playerId: matched?.playerId || activeId || null,
    appName: matched?.appName || np.app_name || null,
    artworkUrl: matched?.artworkUrl || resolveRemoteArtUrl(m.remote_artwork_url || m.artwork_url || np.artwork_url),
    duration: matched?.duration ?? (typeof m.duration === 'number' ? m.duration : null),
    position: matched?.position ?? (typeof m.position === 'number' ? m.position : 0),
    positionTs: matched?.positionTs ?? (typeof m.position_ts === 'number' ? m.position_ts : Date.now() / 1000),
    canSeek: matched?.canSeek ?? Boolean(m.can_seek),
    controls: matched?.controls || m.controls || {},
    players,
  }
  return out
}

export function normalizeRadiosPayload(r) {
  if (!r || typeof r !== 'object') return null
  const out = {}
  if (typeof r.wifi === 'boolean') out.wifi = r.wifi
  if (typeof r.bluetooth === 'boolean') out.bluetooth = r.bluetooth
  if (typeof r.wifi_available === 'boolean') out.wifiAvailable = r.wifi_available
  if (typeof r.bluetooth_available === 'boolean') out.bluetoothAvailable = r.bluetooth_available
  return out
}

const THUMB_GRADIENTS = [
  'linear-gradient(135deg, #0D2F6E, #236AD8)',
  'linear-gradient(135deg, #1E3A5F, #3B82F6)',
  'linear-gradient(135deg, #134E4A, #2563EB)',
  'linear-gradient(135deg, #1E293B, #0A5FE0)',
  'linear-gradient(135deg, #0A5FE0, #60A5FA)',
]

const COLLECTION_COLORS = ['#0A5FE0', '#0E8A44', '#7C3AED', '#EA580C']

function fmtShortDate(iso) {
  if (!iso) return 'Recently'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 12)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function fmtDayGroup(iso) {
  if (!iso) return 'RECENTLY'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'RECENTLY'
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()
}

export function normalizeLibraryList(col, idx = 0) {
  const idStr = String(col.id)
  return {
    id: idStr,
    _remoteId: col.id,
    name: col.title || col.name || 'Collection',
    count: Number(col.item_count ?? col.member_count ?? col.count ?? 0),
    color: col.color || COLLECTION_COLORS[idx % COLLECTION_COLORS.length],
    icon: col.icon || (col.is_favorite ? 'heart' : 'bookmark'),
  }
}

export function normalizeLibraryItem(item, idx = 0) {
  const rawKind = String(item.kind || item.category || 'note').toLowerCase()
  const type = rawKind.includes('video') || rawKind.includes('reel')
    ? 'video'
    : rawKind.includes('game')
      ? 'game'
      : rawKind.includes('article') || rawKind.includes('link')
        ? 'article'
        : 'note'
  const badge = type.toUpperCase()
  const source = item.app || item.source || (item.url ? (() => { try { return new URL(item.url).hostname.replace(/^www\./, '') } catch { return 'Web' } })() : 'Library')
  const dateLabel = fmtShortDate(item.created_at || item.updated_at)
  const rawSummary = item.summary || item.content || item.notes || ''
  const bodyLines = Array.isArray(item.body)
    ? item.body
    : String(rawSummary || item.title || '')
        .split(/\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
  const rawCols = Array.isArray(item.collection_ids)
    ? item.collection_ids
    : Array.isArray(item.collections)
      ? item.collections.map((c) => (typeof c === 'object' ? c.id : c))
      : []

  return {
    id: String(item.id),
    _remoteId: item.id,
    _raw: item,
    type,
    kind: item.kind || type,
    category: item.category || '',
    badge,
    title: item.title || item.url || 'Untitled item',
    subtitle: `${badge[0] + badge.slice(1).toLowerCase()}, ${source}, ${dateLabel}`,
    source,
    author: item.author || item.creator || source,
    dateLabel,
    dayGroup: fmtDayGroup(item.created_at || item.updated_at),
    duration: item.duration || '',
    snippet: rawSummary ? rawSummary.slice(0, 140) : source,
    body: bodyLines.length > 0 ? bodyLines : ['Saved to Library.'],
    tags: Array.isArray(item.tags) ? item.tags : [],
    collections: rawCols.map((c) => String(c)),
    saved: !item.deleted_at && !item.archived,
    thumbGradient: THUMB_GRADIENTS[idx % THUMB_GRADIENTS.length],
    thumbnailUrl: item.id ? api.thumbnailUrl(item.id) : null,
    thumbnail_path: item.thumbnail_path || null,
    media_path: item.media_path || null,
    has_thumbnail: Boolean(item.has_thumbnail || item.thumbnail_path || item.thumbnail_url),
    resources: Array.isArray(item.resources) ? item.resources : [],
    extra_data: item.extra_data || null,
    checklist: Array.isArray(item.checklist) ? item.checklist : null,
    url: item.url || '',
  }
}

export function normalizeTaskRow(row) {
  const isDone = row.status === 'completed' || row.status === 'done'
  const dueAt = row.due_at || row.scheduled_at
  const dueLabel = row.due_date_hint || (dueAt ? fmtShortDate(dueAt) : (row.add_to_my_day ? 'Today' : 'Today'))
  const titleLower = String(row.title || '').toLowerCase()
  const kind = titleLower.includes('pr') || titleLower.includes('code')
    ? 'code'
    : titleLower.includes('slide') || titleLower.includes('deck')
      ? 'slides'
      : titleLower.includes('invoice') || titleLower.includes('pay')
        ? 'receipt'
        : titleLower.includes('flight') || titleLower.includes('trip')
          ? 'plane'
          : titleLower.includes('reply') || titleLower.includes('message')
            ? 'message'
            : titleLower.includes('photo')
              ? 'photo'
              : 'doc'

  return {
    id: String(row.id),
    _remoteId: row.id,
    title: row.title || 'Untitled task',
    note: row.notes || (row.external_source === 'microsoft_todo' ? 'Microsoft To Do' : 'Local'),
    dueLabel,
    bucket: row.bucket === 'upcoming' || row.bucket === 'scheduled' ? 'upcoming' : 'today',
    priority: row.priority || 'medium',
    list: row.list_name || (row.external_source === 'microsoft_todo' ? 'Microsoft To Do' : 'Local'),
    done: isDone,
    kind,
  }
}

export function normalizeConversationSummary(conv, messages = null) {
  const mappedMsgs = Array.isArray(messages)
    ? messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          id: String(m.id),
          role: m.role,
          text: String(m.content || ''),
          citations: [],
        }))
    : []
  return {
    id: String(conv.id),
    _remoteId: conv.id,
    title: conv.title || 'New chat',
    meta: conv.updated_at ? fmtShortDate(conv.updated_at) : 'Saved',
    model: conv.model || 'Auto',
    messages: mappedMsgs,
  }
}

export function extractStatusMetrics(status) {
  if (!status || typeof status !== 'object') return null
  const toPct = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : null)
  return {
    cpu: toPct(status.cpu?.percent),
    memory: toPct(status.memory?.percent),
    gpu: toPct(status.gpu?.percent),
    ...(status.running_apps && typeof status.running_apps === 'object'
      ? { runningApps: status.running_apps }
      : {}),
    ...(status.app_defaults && typeof status.app_defaults === 'object'
      ? { appDefaults: status.app_defaults }
      : {}),
  }
}

export async function hydratePhase2Snapshot() {
  if (!isLiveBackendAvailable()) return { ok: false, offline: true }

  const [statusRes, mediaRes, countsRes, libRes, listsRes, tasksRes, convsRes, msRes] =
    await Promise.allSettled([
      api.remoteStatus(),
      api.get('/remote/media'),
      api.libraryCounts(),
      api.library({ limit: 40, order: 'desc' }),
      api.getLibraryLists(),
      api.tasks({ bucket: 'all', limit: 100 }),
      api.conversations(),
      api.microsoftStatus(),
    ])
  const tmLatency = getTransportManager?.()?.getState?.()?.latency
  const realLatency = _lastWsLatencyMs > 0 ? _lastWsLatencyMs : (typeof tmLatency === 'number' && tmLatency >= 0 ? tmLatency : null)

  const patch = { ok: true, connected: false }
  const pcPatch = {}

  if (statusRes.status === 'fulfilled' && statusRes.value?.host) {
    patch.connected = true
    pcPatch.connected = true
    if (realLatency !== null) pcPatch.latencyMs = realLatency
    if (statusRes.value.host.hostname) {
      pcPatch.name = statusRes.value.host.hostname
    }
    if (typeof statusRes.value.battery?.capacity === 'number') {
      pcPatch.battery = statusRes.value.battery.capacity
    } else {
      pcPatch.battery = null
    }
    const radios = normalizeRadiosPayload(statusRes.value.radios)
    if (radios) {
      Object.assign(pcPatch, radios)
    }
    const statusMetrics = extractStatusMetrics(statusRes.value)
    if (statusMetrics) patch.metrics = statusMetrics
  } else if (listsRes.status === 'fulfilled' || libRes.status === 'fulfilled' || tasksRes.status === 'fulfilled') {
    patch.connected = true
    pcPatch.connected = true
    if (realLatency !== null) pcPatch.latencyMs = realLatency
  }

  if (mediaRes.status === 'fulfilled' && mediaRes.value) {
    const normMedia = normalizeMediaPayload(mediaRes.value)
    if (normMedia) Object.assign(pcPatch, normMedia)
  }

  if (Object.keys(pcPatch).length > 0) patch.pc = pcPatch

  if (listsRes.status === 'fulfilled' && Array.isArray(listsRes.value)) {
    patch.collections = listsRes.value.map((col, idx) => normalizeLibraryList(col, idx))
  }
  if (libRes.status === 'fulfilled' && Array.isArray(libRes.value?.items)) {
    patch.libraryItems = libRes.value.items.map((item, idx) => normalizeLibraryItem(item, idx))
  }
  if (countsRes.status === 'fulfilled' && countsRes.value) {
    patch.libraryCounts = countsRes.value
  }
  if (tasksRes.status === 'fulfilled' && Array.isArray(tasksRes.value)) {
    patch.tasks = tasksRes.value.map(normalizeTaskRow)
  }
  if (convsRes.status === 'fulfilled' && Array.isArray(convsRes.value)) {
    patch.chats = convsRes.value.slice(0, 20).map((c) => normalizeConversationSummary(c))
  }
  if (msRes.status === 'fulfilled' && msRes.value) {
    patch.todoConnected = Boolean(msRes.value.connected)
  }

  return patch
}

export async function fetchConversationMessages(chatId) {
  if (!isLiveBackendAvailable() || !chatId) return null
  const rows = await api.messages(chatId)
  return Array.isArray(rows)
    ? rows
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          id: String(m.id),
          role: m.role,
          text: String(m.content || ''),
          citations: [],
        }))
    : []
}

export async function syncPcControl(patch) {
  if (!isLiveBackendAvailable() || !patch) return
  try {
    if (patch.media) {
      if (typeof patch.media.seekPosition === 'number') {
        await sendRemoteWsOrRest({
          type: 'media_seek',
          position: Math.max(0, Math.round(patch.media.seekPosition)),
          player: patch.media.playerId || undefined,
        })
      } else if (typeof patch.media.action === 'string') {
        await sendRemoteWsOrRest({
          type: 'media_action',
          action: patch.media.action,
          player: patch.media.playerId || undefined,
        })
      } else if (typeof patch.media.playing === 'boolean') {
        await sendRemoteWsOrRest({
          type: 'media_action',
          action: patch.media.playing ? 'play' : 'pause',
          player: patch.media.playerId || undefined,
        })
      }
    }
    if (typeof patch.volume === 'number') {
      await sendRemoteWsOrRest({
        type: 'set_volume',
        volume: Math.max(0, Math.min(100, Math.round(patch.volume))),
      })
    }
    if (typeof patch.muted === 'boolean') {
      await sendRemoteWsOrRest({ type: 'set_mute', muted: patch.muted })
    }
    if (typeof patch.micMuted === 'boolean') {
      await sendRemoteWsOrRest({ type: 'set_mic_mute', muted: patch.micMuted })
    }
    if (typeof patch.sink === 'string' && patch.sink) {
      await sendRemoteWsOrRest({ type: 'set_sink', sink: patch.sink })
    }
    if (typeof patch.source === 'string' && patch.source) {
      await sendRemoteWsOrRest({ type: 'set_source', source: patch.source })
    }
    if (typeof patch.wifi === 'boolean' || typeof patch.bluetooth === 'boolean') {
      await sendRemoteWsOrRest({
        type: 'set_radio',
        ...(typeof patch.wifi === 'boolean' ? { wifi: patch.wifi } : {}),
        ...(typeof patch.bluetooth === 'boolean' ? { bluetooth: patch.bluetooth } : {}),
      })
    }
    if (typeof patch.clipboardText === 'string') {
      await api.remoteClipboardSet(patch.clipboardText)
    }
  } catch {
    // Non-fatal: UI updates optimistically and reconciles on WS push
  }
}

export async function triggerRingPc() {
  if (!isLiveBackendAvailable()) return { ok: false }
  try {
    const id = storedIdentity()
    if (id?.deviceId) {
      return await executeNativePhoneOp('ring', { on: true })
    }
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

export async function triggerPowerAction(action) {
  if (!isLiveBackendAvailable()) return { ok: false }
  try {
    const res = await api.post(`/remote/power/${encodeURIComponent(action)}`, {})
    const draftId = res?.draft_id || res?.draft?.id || res?.id
    if ((res?.state === 'awaiting-approval' || res?.status === 'pending_confirmation') && draftId) {
      return await api.post(`/remote/actions/${encodeURIComponent(draftId)}/decision`, { approved: true })
    }
    return res
  } catch (err) {
    return { ok: false, error: err?.message }
  }
}

export async function runLiveAskTurn({
  chat,
  prompt,
  modelObj,
  onDelta,
  signal,
}) {
  if (isLiveBackendAvailable() && modelObj?.provider !== 'PhoneOnly') {
    let remoteId = chat?._remoteId
    if (!remoteId) {
      const created = await api.createConversation('auto', '', String(prompt || '').slice(0, 36))
      remoteId = created?.id || created?.conversation?.id
    }
    if (remoteId) {
      let acc = ''
      await api.turn({
        conversationId: remoteId,
        message: prompt,
        model: modelObj?.id && !modelObj.id.startsWith('local-') ? modelObj.id : undefined,
        signal,
        onEvent: (evt) => {
          if (evt.type === 'assistant_delta' && evt.text) {
            acc += evt.text
            onDelta?.(acc)
          } else if (evt.type === 'assistant_text' && evt.text) {
            acc = evt.text
            onDelta?.(acc)
          } else if (evt.type === 'done' && evt.text && !acc) {
            acc = evt.text
            onDelta?.(acc)
          } else if (evt.type === 'error') {
            throw new Error(evt.message || 'Model request failed')
          }
        },
      })
      return { text: acc || 'Done.', remoteId }
    }
  }

  // Fallback to standalone phone LLM using synced bundle or stored Gemini key
  const bundle = await getBundle().catch(() => null)
  const geminiKey = await getSecureKey('GEMINI_API_KEY').catch(() => null)
  const llmConfig = bundle?.llm ? { ...bundle.llm } : { providers: [] }
  if (geminiKey && !(llmConfig.providers || []).some((p) => p.api_key === geminiKey)) {
    llmConfig.providers = [
      ...(llmConfig.providers || []),
      { provider: 'google', api_key: geminiKey, model: 'gemini-3.5-flash-lite' },
    ]
  }
  const hasAnyKey = Boolean(
    llmConfig.api_key || (llmConfig.providers || []).some((p) => Boolean(p?.api_key))
  )
  if (!hasAnyKey) {
    const err = new Error('No PC connection or API key configured yet. Pair your PC or add a Gemini key in Settings.')
    err.code = 'NO_PROVIDER'
    throw err
  }

  let acc = ''
  const history = [
    ...((chat?.messages || []).map((m) => ({ role: m.role, content: m.text }))),
    { role: 'user', content: prompt },
  ]
  const res = await chatWithLlm({
    llmConfig,
    selectedModel: modelObj?.id || null,
    messages: history,
    systemPrompt: 'You are Amethyst, a helpful personal AI companion.',
    signal,
    onDelta: (chunk) => {
      acc += chunk
      onDelta?.(acc)
    },
  })
  return { text: res?.text || acc || 'Done.', remoteId: chat?._remoteId || null }
}

// ---------------------------------------------------------------------------
// Phase 3 live helpers: PC files, transfers, clipboard, reconnect, timeline
// ---------------------------------------------------------------------------

export function normalizeRemoteAssetKey(urlOrPath = '') {
  const raw = String(urlOrPath || '').trim()
  if (!raw) return ''
  let pathPart = raw
  const apiIdx = raw.indexOf('/api/remote/')
  if (apiIdx >= 0) {
    pathPart = raw.slice(apiIdx + '/api'.length)
  } else if (raw.startsWith('/remote/')) {
    pathPart = raw
  } else {
    return raw
  }
  const [pathname, queryStr = ''] = pathPart.split('?')
  if (!queryStr) return pathname
  const params = new URLSearchParams(queryStr)
  params.delete('token')
  const rest = params.toString()
  return rest ? `${pathname}?${rest}` : pathname
}

export function resolveRemoteAssetUrl(urlOrPath = '') {
  const raw = String(urlOrPath || '').trim()
  if (!raw) return ''
  if (raw.startsWith('blob:') || raw.startsWith('data:')) return raw
  const key = normalizeRemoteAssetKey(raw)
  if (key.startsWith('/remote/')) {
    if (!isLiveBackendAvailable()) return ''
    return appendAuthToken(`${getBase()}${key}`)
  }
  return raw.includes('/api/') ? appendAuthToken(raw) : raw
}

export async function fetchPcFiles(relPath = '/') {
  if (!isLiveBackendAvailable()) return null
  return api.get(`/remote/fs/list?path=${encodeURIComponent(relPath || '/')}`)
}

export function getRemotePcThumbUrl(relPath, size = 192) {
  if (!relPath) return ''
  return `/remote/fs/thumbnail?path=${encodeURIComponent(relPath)}&size=${encodeURIComponent(String(size))}`
}

export function getRemoteTransferThumbUrl(fileName, size = 192) {
  if (!fileName) return ''
  return `/remote/files/thumbnail/${encodeURIComponent(fileName)}?size=${encodeURIComponent(String(size))}`
}

export function getRemoteSyncedThumbUrl(fileName, size = 192) {
  if (!fileName) return ''
  return `/remote/shared/thumbnail/${encodeURIComponent(fileName)}?size=${encodeURIComponent(String(size))}`
}

export function getRemoteFileIconUrl({ path = '', ext = '', name = '' } = {}) {
  if (!path && !ext && !name) return ''
  const qs = new URLSearchParams()
  if (path) qs.set('path', path)
  if (ext) qs.set('ext', ext)
  if (name) qs.set('name', name)
  return `/remote/fs/icon?${qs.toString()}`
}

export function getRemoteFileDownloadUrl(item, { inline = false } = {}) {
  if (!isLiveBackendAvailable()) return ''
  const name = item?.remoteName || item?.fileName || item?.name || ''
  const baseUrl = item?.path
    ? `${getBase()}/remote/fs/download?path=${encodeURIComponent(item.path)}${inline ? '&inline=true' : ''}`
    : item?.isSynced
      ? `${getBase()}/remote/shared/download/${encodeURIComponent(name)}${inline ? '?inline=true' : ''}`
      : `${getBase()}/remote/files/download/${encodeURIComponent(name)}${inline ? '?inline=true' : ''}`
  return appendAuthToken(baseUrl)
}

export async function fetchRemoteFilePreview(item) {
  if (!isLiveBackendAvailable()) return null
  const name = item?.remoteName || item?.fileName || item?.name || ''
  if (item?.path) {
    return api.get(`/remote/fs/preview?path=${encodeURIComponent(item.path)}`)
  }
  if (name) {
    return api.get(
      item?.isSynced
        ? `/remote/shared/preview/${encodeURIComponent(name)}`
        : `/remote/files/preview/${encodeURIComponent(name)}`
    )
  }
  return null
}

export async function uploadSyncedFileToPc(file) {
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  const formData = new FormData()
  formData.append('file', file)
  const res = await fetch(`${getBase()}/remote/shared/upload`, {
    method: 'POST',
    headers: { ...getAuthHeaders() },
    body: formData,
  })
  if (!res.ok) {
    let detail = res.statusText
    try { detail = (await res.json()).detail || detail } catch {}
    throw new Error(detail || 'Upload failed')
  }
  return res.json()
}

export async function deleteSyncedFile(fileName) {
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  return api.delete(`/remote/shared/files/${encodeURIComponent(fileName)}`)
}

export async function fetchSharedFolder() {
  if (!isLiveBackendAvailable()) return null
  return api.get('/remote/shared')
}

export async function saveSharedNote({ text, title = '', kind = 'auto', pinned = false, source = 'phone' }) {
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  return api.post('/remote/shared/notes', { text, title, kind, pinned, source })
}

export async function updateSharedNote(noteId, patch = {}) {
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  return api.patch(`/remote/shared/notes/${encodeURIComponent(noteId)}`, patch)
}

export async function deleteSharedNote(noteId) {
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  return api.delete(`/remote/shared/notes/${encodeURIComponent(noteId)}`)
}

export async function deleteRemoteTransferFile(fileName) {
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  return api.remoteDeleteFile(fileName)
}

export async function listLocalPhoneSharedFiles(limit = 60) {
  try {
    const res = await executeNativePhoneOp('files.listLocal', { limit })
    return Array.isArray(res?.items) ? res.items : []
  } catch {
    return []
  }
}

export async function openLocalPhoneFile({ uri = '', name = '', mime = '' } = {}) {
  const res = await executeNativePhoneOp('files.openLocal', { uri, name, mime })
  if (!res?.ok) throw new Error('Could not open file on phone')
  return res
}

export async function openPhoneSharedFolder() {
  return executeNativePhoneOp('files.openSharedFolder', {})
}

export async function openExternalMediaUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim()
  if (!/^https?:\/\//i.test(cleaned)) {
    throw new Error('Only http(s) URLs can open on phone')
  }
  if (isNativePhone()) {
    try {
      const res = await executeNativePhoneOp('system.openUrl', { url: cleaned })
      if (res?.ok) return res
    } catch {
      // Fall back to standard browser window open when native plugin rejects.
    }
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(cleaned, '_blank', 'noopener,noreferrer')
    return { ok: true }
  }
  return { ok: false }
}

export async function fetchPlayableMediaStream({ pageUrl = '', title = '' } = {}) {
  if (!isLiveBackendAvailable()) return { ok: false, error: 'PC offline' }
  const params = new URLSearchParams()
  if (pageUrl) params.set('url', String(pageUrl))
  if (title) params.set('title', String(title))
  try {
    const res = await api.get(`/remote/media/playable?${params.toString()}`)
    const streams = Array.isArray(res?.streams)
      ? res.streams
          .filter((s) => s && s.url)
          .map((s) => ({
            ...s,
            url: resolveRemoteAssetUrl(s.url),
          }))
      : []
    return {
      ok: Boolean(res?.ok && streams.length > 0),
      title: res?.title || title || 'Media',
      duration: typeof res?.duration === 'number' ? res.duration : null,
      posterUrl: res?.poster_url ? resolveRemoteAssetUrl(res.poster_url) : '',
      pageUrl: res?.page_url || pageUrl || '',
      youtubeEmbedId: res?.youtube_embed_id || '',
      defaultUrl: streams[0]?.url || (res?.default_url ? resolveRemoteAssetUrl(res.default_url) : ''),
      streams,
      error: res?.error || '',
    }
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to resolve media stream', streams: [] }
  }
}

export async function sendNativePhotoToPc(photoItem) {
  if (!photoItem) throw new Error('No photo selected')
  if (!isLiveBackendAvailable()) throw new Error('PC offline')
  const fileName = photoItem.fileName || `photo_${Date.now()}.jpg`
  if (isNativePhone() && photoItem.nativeId) {
    const nat = await executeNativePhoneOp('photos.read', { id: String(photoItem.nativeId) })
    if (nat?.ok && nat?.base64) {
      const bin = atob(nat.base64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
      const blob = new Blob([bytes], { type: nat.mime || photoItem.mime || 'image/jpeg' })
      return uploadFileToPc(blob, nat.name || fileName)
    }
  }
  if (photoItem.thumbUrl && photoItem.thumbUrl.startsWith('data:')) {
    const res = await fetch(photoItem.thumbUrl)
    const blob = await res.blob()
    return uploadFileToPc(blob, fileName)
  }
  throw new Error('Could not read photo bytes from device')
}

export async function fetchRemoteMediaBlobUrl(item, { inline = true } = {}) {
  const url = getRemoteFileDownloadUrl(item, { inline })
  if (!url) return ''
  const key = normalizeRemoteAssetKey(url)
  const cached = _remoteImgCache.get(key)
  if (cached) return cached
  try {
    const res = await fetch(url, { headers: { ...getAuthHeaders() } })
    if (!res.ok) return ''
    const blob = await res.blob()
    if (!blob || blob.size === 0) return ''
    const objUrl = URL.createObjectURL(blob)
    _remoteImgCache.set(key, objUrl)
    return objUrl
  } catch {
    return ''
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'))
    reader.readAsDataURL(blob)
  })
}

async function saveBlobOnDevice(blob, fileName, explicitMime = '') {
  const cleanName = String(fileName || 'download').replace(/[/\\]/g, '_')
  const mime = explicitMime || blob?.type || 'application/octet-stream'
  if (isNativeMobile()) {
    const base64 = await blobToBase64(blob)
    try {
      const nat = await executeNativePhoneOp('files.saveLocal', { name: cleanName, mime, base64 })
      if (nat?.ok) {
        return {
          savedPath: nat.relativePath || `Downloads/Amethyst/${cleanName}`,
          uri: nat.uri || '',
          name: nat.name || cleanName,
          mime: nat.mime || mime,
        }
      }
    } catch {
      // Fall through to Capacitor Documents directory
    }
    try {
      const { Filesystem, Directory } = await import('@capacitor/filesystem')
      const targetPath = `Amethyst/${cleanName}`
      await Filesystem.writeFile({
        path: targetPath,
        data: base64,
        directory: Directory.Documents,
        recursive: true,
      })
      return { savedPath: `Documents/${targetPath}`, uri: '', name: cleanName, mime }
    } catch {
      // Fall through to browser download when Filesystem permission unavailable
    }
  }
  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
    const objUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = objUrl
    a.download = cleanName
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000)
  }
  return { savedPath: '', uri: '', name: cleanName, mime }
}

export async function downloadPcFileToPhone(entry) {
  if (entry?.rawFile instanceof File || entry?.rawFile instanceof Blob) {
    const saved = await saveBlobOnDevice(
      entry.rawFile,
      entry?.fileName || entry?.name || 'download',
      entry?.mime || entry.rawFile.type || ''
    )
    return { size: entry.rawFile.size, name: entry?.fileName || entry?.name || 'download', ...saved }
  }
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  const url = getRemoteFileDownloadUrl(entry)
  const res = await fetch(url, { headers: { ...getAuthHeaders() } })
  if (!res.ok) {
    let detail = res.statusText || 'Download failed'
    try { detail = (await res.json()).detail || detail } catch {}
    throw new Error(detail)
  }
  const blob = await res.blob()
  const fileName = entry?.fileName || entry?.name || 'download'
  const saved = await saveBlobOnDevice(blob, fileName, entry?.mime || res.headers?.get?.('content-type') || '')
  return { size: blob.size, name: fileName, ...saved }
}

export async function uploadFileToPc(fileOrBlob, fileName = 'upload.bin') {
  if (!isLiveBackendAvailable()) throw new Error('PC is offline')
  const fileObj =
    typeof File !== 'undefined' && fileOrBlob instanceof File
      ? fileOrBlob
      : typeof File !== 'undefined'
        ? new File([fileOrBlob], fileName, { type: fileOrBlob?.type || 'application/octet-stream' })
        : fileOrBlob
  return api.uploadRemoteFile(fileObj)
}

export async function fetchRemoteFilesQueue(pcName = 'cavelinux') {
  if (!isLiveBackendAvailable()) return null
  try {
    const res = await api.remoteFiles()
    const list = Array.isArray(res?.files) ? res.files : []
    return list
      .filter((f) => !f.is_dir)
      .map((f, idx) => {
        const sizeBytes = Number(f.size_bytes ?? f.size ?? 0)
        const parsedModified = f.modified
          ? Number(f.modified) * 1000
          : f.modified_at
            ? Date.parse(String(f.modified_at).replace(' ', 'T')) || Date.now()
            : Date.now()
        const kind = f.kind || (/\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(f.name) ? 'image' : 'file')
        const ext = f.ext || (f.name.includes('.') ? f.name.split('.').pop().toLowerCase() : '')
        return {
          id: `remote-file-${f.name}`,
          direction: 'pc-to-phone',
          source: pcName,
          target: 'Amethyst Transfers',
          fileName: f.name,
          remoteName: f.name,
          ext,
          mime: f.mime || 'application/octet-stream',
          kind,
          thumbUrl: kind === 'image' || kind === 'video' ? getRemoteTransferThumbUrl(f.name) : '',
          size: sizeBytes,
          transferredBytes: sizeBytes,
          progress: 100,
          status: 'complete',
          verified: true,
          createdAt: (Number.isFinite(parsedModified) ? parsedModified : Date.now()) - idx,
          updatedAt: Number.isFinite(parsedModified) ? parsedModified : Date.now(),
        }
      })
  } catch {
    return null
  }
}

export async function readPhoneClipboardText() {
  try {
    const nat = await executeNativePhoneOp('clipboard.get')
    const nativeText = String(nat?.text || '').trim()
    if (nativeText) return nativeText
  } catch {}
  if (isNativeMobile()) {
    try {
      const { Clipboard } = await import('@capacitor/clipboard')
      const cap = await Clipboard.read()
      const capText = String(cap?.value || '').trim()
      if (capText) return capText
    } catch {}
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      const webText = String((await navigator.clipboard.readText()) || '').trim()
      if (webText) return webText
    }
  } catch {}
  return ''
}

export async function probePcReconnect() {
  const tm = getTransportManager?.()
  const path = tm ? await tm.probe() : 'offline'
  const tmState = tm?.getState?.() || { path, latency: -1 }
  try {
    const ping = await api.ping()
    if (ping?.ok) {
      return { ok: true, path: tmState.path, latency: tmState.latency }
    }
  } catch {
    // Fall through to offline result
  }
  return { ok: false, path: 'offline', latency: -1 }
}

export async function requestPcWake() {
  if (!isLiveBackendAvailable()) return { supported: false, sent: false }
  try {
    const res = await api.remoteWake()
    return {
      supported: Boolean(res?.mac || res?.wake_supported || res?.broadcast_sent),
      sent: Boolean(res?.broadcast_sent || res?.ok || res?.mac),
      ...res,
    }
  } catch (err) {
    return { supported: false, sent: false, error: err?.message }
  }
}

export async function fetchLiveClips() {
  const collected = []
  if (isLiveBackendAvailable()) {
    try {
      const res = await api.remoteClipboardGet()
      const text = String(res?.text || '').trim()
      if (text) {
        collected.push({
          id: `clip-pc-${text.slice(0, 16)}`,
          type: 'text',
          preview: text.slice(0, 120),
          fullValue: text,
          sourceDevice: 'PC',
          direction: 'pc-to-phone',
          timeLabel: 'From PC, now',
          pinned: false,
          sensitive: false,
          createdAt: Date.now(),
        })
      }
    } catch {
      // Ignore if PC clipboard unavailable (e.g. headless)
    }
  }
  const nativeText = await readPhoneClipboardText().catch(() => '')
  if (nativeText) {
    collected.push({
      id: `clip-phone-${nativeText.slice(0, 16)}`,
      type: 'text',
      preview: nativeText.slice(0, 120),
      fullValue: nativeText,
      sourceDevice: 'phone',
      direction: 'phone-to-pc',
      timeLabel: 'On phone, now',
      pinned: false,
      sensitive: false,
      createdAt: Date.now() - 1,
    })
  }
  return collected
}

export async function fetchLiveTimeline(pcName = 'cavelinux') {
  if (!isLiveBackendAvailable()) return null
  try {
    const res = await api.get('/remote/audit?limit=30')
    const rows = Array.isArray(res?.audit) ? res.audit : []
    return rows.map((r) => ({
      id: `audit-${r.id}`,
      type: r.action === 'wake' || r.action === 'sleep' || r.action === 'shutdown' ? 'pc' : 'command',
      icon: 'check',
      title: String(r.action || 'Action').replace(/_/g, ' '),
      detail: r.error ? `Failed: ${r.error}` : `${pcName} · ${r.decision || 'approved'}`,
      device: pcName,
      timeLabel: r.created_at ? fmtShortDate(r.created_at) : 'Recently',
      dateGroup: 'Today',
      createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
    }))
  } catch {
    return null
  }
}

export async function scanLiveNearbyDevices() {
  if (!isLiveBackendAvailable()) return null
  try {
    const st = await api.remoteStatus()
    if (!st?.host) return []
    return [
      {
        id: 'pc-host',
        name: st.host.hostname || 'Desktop PC',
        kind: 'pc',
        online: true,
        paired: true,
      },
    ]
  } catch {
    return null
  }
}

const _mobileAppIconCache = new Map()

export async function fetchLiveAppIcons(packages = []) {
  const unique = Array.from(
    new Set((packages || []).filter((p) => typeof p === 'string' && p.trim().length > 0))
  )
  const missing = unique.filter((p) => !_mobileAppIconCache.has(p))
  if (missing.length > 0) {
    try {
      for (let i = 0; i < missing.length; i += 24) {
        const batch = missing.slice(i, i + 24)
        const res = await executeNativePhoneOp('apps.icons', { packages: batch.join(',') })
        const icons = res?.icons && typeof res.icons === 'object' ? res.icons : {}
        for (const [pkg, dataUrl] of Object.entries(icons)) {
          if (pkg && typeof dataUrl === 'string' && dataUrl) {
            _mobileAppIconCache.set(pkg, dataUrl)
          }
        }
      }
    } catch {
      // Ignore icon lookup failure when bridge is offline.
    }
  }
  const out = {}
  for (const pkg of unique) {
    if (_mobileAppIconCache.has(pkg)) out[pkg] = _mobileAppIconCache.get(pkg)
  }
  return out
}

function formatMobileNotifAge(tsMs) {
  const num = Number(tsMs || 0)
  if (!num || Number.isNaN(num)) return 'Now'
  const diffSec = Math.max(0, Math.round((Date.now() - num) / 1000))
  if (diffSec < 60) return 'Now'
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  return new Date(num).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function extractMobileOtp(text) {
  const m = String(text || '').match(
    /(?:code|otp|pin|verification|verify|passcode|token)[^\d]{0,16}(\d{4,8})|(\d{4,8})[^\d]{0,16}(?:code|otp|pin|verification)/i
  )
  return m ? (m[1] || m[2] || '') : ''
}

export async function fetchLiveNotifications() {
  try {
    const res = await executeNativePhoneOp('notifications.list', { limit: 40 })
    const items = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res?.notifications)
        ? res.notifications
        : null
    if (!items) return null
    return items
      .filter((n) => n && n.package !== 'app.amethyst.companion' && n.packageName !== 'app.amethyst.companion')
      .map((n, idx) => {
        const app = n.app || n.appName || n.package || n.packageName || 'Notification'
        const packageName = n.package || n.packageName || ''
        const title = n.title || app
        const bigText = typeof n.bigText === 'string' ? n.bigText : ''
        const rawBody = typeof n.text === 'string' ? n.text : typeof n.body === 'string' ? n.body : ''
        const body = bigText.length > rawBody.length ? bigText : rawBody
        const actions = Array.isArray(n.actions) ? n.actions : []
        const messages = Array.isArray(n.messages) ? n.messages.filter((m) => m && m.text) : []
        const canReply = typeof n.canReply === 'boolean' ? n.canReply : actions.some((a) => a && a.reply)
        const otpCode = extractMobileOtp(`${title} ${body}`)
        const postTime = Number(n.when || n.postTime || Date.now())
        const rawCat = String(n.category || '').toLowerCase()
        const isChat = canReply || rawCat === 'msg' || messages.length > 0
        const category = otpCode ? 'codes' : isChat ? 'chats' : 'system'
        const ageMs = Math.max(0, Date.now() - postTime)
        return {
          id: n.key || `native-notif-${idx}`,
          key: n.key || '',
          app,
          packageName,
          title,
          conversationTitle: typeof n.conversationTitle === 'string' ? n.conversationTitle : '',
          subtext: typeof n.subtext === 'string' ? n.subtext : typeof n.summary === 'string' ? n.summary : '',
          body,
          messages,
          canReply,
          actions,
          otpCode,
          postTime,
          timeLabel: formatMobileNotifAge(postTime),
          group: ageMs < 2 * 3600 * 1000 ? 'now' : 'earlier',
          category,
          icon: otpCode ? 'shield' : rawCat === 'call' ? 'call' : isChat ? 'msg' : 'bell',
          actionLabel: otpCode ? 'Copy code' : canReply ? 'Reply' : 'Clear',
          actionType: otpCode ? 'copy-code' : canReply ? 'reply' : 'clear',
          read: false,
          sensitive: Boolean(otpCode),
        }
      })
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Phase 4 live helpers: Remote WS/input, screen stream, screenshot, apps
// ---------------------------------------------------------------------------

let _remoteWs = null
let _wsPingTimer = null
let _wsPongWatchdog = null
let _wsReconnectTimer = null
let _lastWsLatencyMs = -1
const _WS_PING_INTERVAL_MS = 7000
const _WS_PONG_TIMEOUT_MS = 3000
const _syncListeners = new Set()
const _binaryListeners = new Set()

function emitSyncEvent(msg) {
  for (const fn of _syncListeners) {
    try { fn(msg) } catch { /* ignore subscriber error */ }
  }
}

function clearPongWatchdog() {
  if (_wsPongWatchdog) {
    clearTimeout(_wsPongWatchdog)
    _wsPongWatchdog = null
  }
}

function sendWsPing(ws) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  try {
    ws.send(JSON.stringify({ type: 'ping', time: performance.now() }))
    clearPongWatchdog()
    _wsPongWatchdog = setTimeout(() => {
      _wsPongWatchdog = null
      if (_remoteWs === ws) {
        _lastWsLatencyMs = -1
        try { ws.close() } catch {}
      }
    }, _WS_PONG_TIMEOUT_MS)
  } catch {
    // Ignore ping errors on closing socket
  }
}

function ensureRemoteSocket() {
  if (typeof WebSocket === 'undefined' || !isLiveBackendAvailable() || isManuallyDisconnected()) return null
  if (_remoteWs && _remoteWs.readyState === WebSocket.OPEN) return _remoteWs
  if (_remoteWs && _remoteWs.readyState === WebSocket.CONNECTING) return _remoteWs
  try {
    const url = buildWsUrl('/api/remote/ws')
    if (!url) return null
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => {
      if (isManuallyDisconnected()) {
        try { ws.close(1000, 'manual_disconnect') } catch {}
        return
      }
      if (_wsReconnectTimer) {
        clearTimeout(_wsReconnectTimer)
        _wsReconnectTimer = null
      }
      try {
        ws.send(JSON.stringify({
          type: 'auth_hello',
          client: 'app.amethyst.companion',
          protocol: 'amethyst-link/2',
          device_name: getDeviceLabel(),
        }))
      } catch {}
      sendWsPing(ws)
      if (_wsPingTimer) clearInterval(_wsPingTimer)
      _wsPingTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        sendWsPing(ws)
      }, _WS_PING_INTERVAL_MS)
    }
    ws.onmessage = (ev) => {
      clearPongWatchdog()
      if (ev.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(ev.data)
        for (const fn of _binaryListeners) {
          try { fn(bytes) } catch {}
        }
        return
      }
      try {
        const msg = JSON.parse(ev.data)
        if (msg?.type === 'pong' && typeof msg.time === 'number') {
          const rtt = Math.max(1, Math.round(performance.now() - msg.time))
          _lastWsLatencyMs = rtt
          emitSyncEvent({ type: 'sync_event', event: 'latency', data: { latencyMs: rtt } })
          return
        }
        if (msg?.type === 'host_disconnect') {
          setManualDisconnect(true)
          teardownRemoteSocket({ sendDisconnect: false })
          const tm = getTransportManager?.()
          tm?.stopAutoProbe?.()
          const online = typeof navigator !== 'undefined' ? Boolean(navigator.onLine) : false
          tm?.forcePath?.(online ? 'standalone' : 'offline')
          stopRelay({ clearConfig: false }).catch(() => {})
          stopLinkTunnel().catch(() => {})
          emitSyncEvent({ type: 'sync_event', event: 'host_disconnect', data: msg })
          return
        }
        if (msg?.type === 'host_revoked') {
          emitSyncEvent({ type: 'sync_event', event: 'host_revoked', data: msg })
          unpairFromBackend().catch(() => {})
          return
        }
        if (msg?.type === 'permissions_updated') {
          emitSyncEvent({ type: 'sync_event', event: 'permissions_updated', data: msg })
          return
        }
        if (msg?.type === 'sync_event') {
          emitSyncEvent(msg)
        }
      } catch {
        // Ignore malformed WS message
      }
    }
    const scheduleReconnect = () => {
      clearPongWatchdog()
      if (_remoteWs === ws) _remoteWs = null
      if (_wsPingTimer) {
        clearInterval(_wsPingTimer)
        _wsPingTimer = null
      }
      if (_syncListeners.size > 0 && !_wsReconnectTimer && !isManuallyDisconnected()) {
        _wsReconnectTimer = setTimeout(async () => {
          _wsReconnectTimer = null
          if (isManuallyDisconnected()) return
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
            try {
              const tm = getTransportManager?.()
              if (tm && !isManuallyDisconnected()) {
                const cur = tm.getState()
                const fresh = (cur?.path === 'direct' || cur?.path === 'relayed') && (Date.now() - (cur?.lastProbe || 0) < 3000)
                if (!fresh) {
                  await tm.probe()
                }
                if (isManuallyDisconnected()) return
                const st = tm.getState()
                if (st?.path === 'direct' && st?.hostUrl) safeStorage.setItem('amethyst.pc_host', st.hostUrl)
              }
            } catch {}
            if (!isManuallyDisconnected()) ensureRemoteSocket()
          }
        }, 300)
      }
    }
    ws.onclose = scheduleReconnect
    ws.onerror = scheduleReconnect
    _remoteWs = ws
    return ws
  } catch {
    return null
  }
}

export function subscribeRemoteSyncEvents(handler) {
  if (typeof handler !== 'function') return () => {}
  _syncListeners.add(handler)
  ensureRemoteSocket()
  return () => {
    _syncListeners.delete(handler)
  }
}

export function subscribeRemoteBinaryFrames(handler) {
  if (typeof handler !== 'function') return () => {}
  _binaryListeners.add(handler)
  ensureRemoteSocket()
  return () => {
    _binaryListeners.delete(handler)
  }
}

export function sendRemoteWsBinary(bytes) {
  const ws = ensureRemoteSocket()
  if (ws && ws.readyState === WebSocket.OPEN && bytes) {
    try {
      ws.send(bytes)
      return true
    } catch {
      return false
    }
  }
  return false
}

export function reconnectRemoteSocket({ force = false } = {}) {
  if (isManuallyDisconnected()) return null
  const targetWsOrigin = (getApiOrigin() || '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:')
  const wrongOrigin = Boolean(_remoteWs && targetWsOrigin && !_remoteWs.url?.startsWith(targetWsOrigin))
  if (_remoteWs && (force || wrongOrigin || _remoteWs.readyState === WebSocket.CONNECTING)) {
    const stale = _remoteWs
    _remoteWs = null
    try { stale.close() } catch {}
  } else if (_remoteWs && _remoteWs.readyState === WebSocket.OPEN) {
    sendWsPing(_remoteWs)
    return _remoteWs
  }
  return ensureRemoteSocket()
}

export async function sendRemoteWsOrRest(payload) {
  if (!isLiveBackendAvailable() || !payload) return { ok: false }
  const ws = ensureRemoteSocket()
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload))
      return { ok: true, via: 'ws' }
    } catch {
      // Fallback to REST below
    }
  }
  try {
    const t = payload.type
    if (t === 'set_volume') {
      return await api.remoteVolume(payload.volume)
    }
    if (t === 'set_mute') {
      return await api.remoteMute(payload.muted ?? null)
    }
    if (t === 'set_mic_mute') {
      return await api.remoteMicMute(payload.muted ?? null)
    }
    if (t === 'set_sink') {
      return await api.remoteSink(payload.sink)
    }
    if (t === 'set_source') {
      return await api.remoteSource(payload.source)
    }
    if (t === 'media_action') {
      return await api.remoteMediaAction(payload.action, payload.player ?? null)
    }
    if (t === 'media_seek') {
      return await api.remoteSeek(payload.position, payload.player ?? null)
    }
    if (t === 'set_radio') {
      return await api.post('/remote/system/radios', {
        ...(typeof payload.wifi === 'boolean' ? { wifi: payload.wifi } : {}),
        ...(typeof payload.bluetooth === 'boolean' ? { bluetooth: payload.bluetooth } : {}),
      })
    }
    if (t === 'app_focus') {
      return await api.post('/remote/applications/focus', { target: payload.target })
    }
    if (t === 'mouse_move') {
      return await api.remoteMouse({
        action: 'move',
        dx: payload.dx || 0,
        dy: payload.dy || 0,
        absolute: Boolean(payload.absolute),
        x: payload.x ?? null,
        y: payload.y ?? null,
      })
    }
    if (t === 'mouse_click') {
      return await api.remoteMouse({
        action: 'click',
        button: payload.button || 'left',
        double: Boolean(payload.double),
      })
    }
    if (t === 'mouse_down' || t === 'mouse_up') {
      return await api.remoteMouse({
        action: t === 'mouse_down' ? 'down' : 'up',
        button: payload.button || 'left',
      })
    }
    if (t === 'touch_event') {
      return await api.post('/remote/input/touch', {
        action: payload.action || 'move',
        x: Number(payload.x ?? 0.5),
        y: Number(payload.y ?? 0.5),
        monitor: Number(payload.monitor ?? 0),
      })
    }
    if (t === 'mouse_scroll') {
      return await api.remoteMouse({
        action: 'scroll',
        dx: payload.dx || 0,
        dy: payload.dy || 0,
      })
    }
    if (t === 'keyboard_type') {
      return await api.remoteKeyboard({ action: 'type', text: String(payload.text || '') })
    }
    if (t === 'keyboard_press') {
      return await api.remoteKeyboard({ action: 'press', key: String(payload.key || '') })
    }
    if (t === 'keyboard_combo') {
      return await api.remoteKeyboard({ action: 'combo', keys: payload.keys || [] })
    }
    if (t === 'gamepad_state') {
      return await api.post('/remote/input/gamepad', {
        pressed: payload.pressed || [],
        left: payload.left || {},
        right: payload.right || {},
        lt: payload.lt || 0,
        rt: payload.rt || 0,
      })
    }
    if (t === 'webcam_frame') {
      return await api.post('/remote/phone-camera/frame', {
        image: payload.image || '',
        facing: payload.facing || 'back',
        ...(payload.width != null ? { width: Number(payload.width) } : {}),
        ...(payload.height != null ? { height: Number(payload.height) } : {}),
        ...(payload.fps != null ? { fps: Number(payload.fps) } : {}),
        ...(payload.zoom != null ? { zoom: Number(payload.zoom) } : {}),
      })
    }
    if (t === 'webcam_stop') {
      return await api.post('/remote/phone-camera/stop', {})
    }
    if (t === 'present_black') {
      return await api.post('/remote/present/overlay', { black: Boolean(payload.active) })
    }
    if (t === 'present_white') {
      return await api.post('/remote/present/overlay', { white: Boolean(payload.active) })
    }
    if (t === 'present_laser') {
      return await api.post('/remote/present/overlay', { laser: Boolean(payload.active) })
    }
  } catch {
    return { ok: false }
  }
  return { ok: false }
}

export async function sendGamepadState(state) {
  if (!isLiveBackendAvailable() || !state) return { ok: false }
  return sendRemoteWsOrRest({
    type: 'gamepad_state',
    pressed: Array.isArray(state.pressed) ? state.pressed : [],
    left: state.left || { x: 0, y: 0 },
    right: state.right || { x: 0, y: 0 },
    lt: Number(state.lt || 0),
    rt: Number(state.rt || 0),
  })
}

const BINARY_WEBCAM_JPEG = 0x03
let _lastWebcamMetaSig = ''

export async function sendPhoneCameraFrame(imageOrBlob, metaOrFacing = 'back') {
  if (!isLiveBackendAvailable() || !imageOrBlob) return { ok: false }
  const meta =
    typeof metaOrFacing === 'string'
      ? { facing: metaOrFacing }
      : { ...(metaOrFacing || {}) }
  const ws = ensureRemoteSocket()
  if (ws && ws.readyState === WebSocket.OPEN) {
    if (ws.bufferedAmount > 128 * 1024) {
      return { ok: false, skipped: true }
    }
    if (typeof Blob !== 'undefined' && imageOrBlob instanceof Blob) {
      const metaSig = `${meta.facing || 'back'}|${meta.width || ''}|${meta.height || ''}|${meta.fps || ''}|${meta.zoom || ''}`
      if (metaSig !== _lastWebcamMetaSig) {
        _lastWebcamMetaSig = metaSig
        try {
          ws.send(
            JSON.stringify({
              type: 'webcam_meta',
              facing: meta.facing || 'back',
              ...(meta.width != null ? { width: meta.width } : {}),
              ...(meta.height != null ? { height: meta.height } : {}),
              ...(meta.fps != null ? { fps: meta.fps } : {}),
              ...(meta.zoom != null ? { zoom: meta.zoom } : {}),
            })
          )
        } catch {}
      }
      try {
        const buf = await imageOrBlob.arrayBuffer()
        const packet = new Uint8Array(buf.byteLength + 1)
        packet[0] = BINARY_WEBCAM_JPEG
        packet.set(new Uint8Array(buf), 1)
        ws.send(packet)
        return { ok: true, via: 'ws-bin' }
      } catch {
        return { ok: false }
      }
    }
  }
  let image = imageOrBlob
  if (typeof Blob !== 'undefined' && imageOrBlob instanceof Blob) {
    image = await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '')
      reader.onerror = () => resolve('')
      reader.readAsDataURL(imageOrBlob)
    })
    if (!image) return { ok: false }
  }
  return sendRemoteWsOrRest({
    type: 'webcam_frame',
    image,
    facing: meta.facing || 'back',
    ...(meta.width != null ? { width: meta.width } : {}),
    ...(meta.height != null ? { height: meta.height } : {}),
    ...(meta.fps != null ? { fps: meta.fps } : {}),
    ...(meta.zoom != null ? { zoom: meta.zoom } : {}),
  })
}

export async function stopPhoneCameraStream() {
  if (!isLiveBackendAvailable()) return { ok: false }
  return sendRemoteWsOrRest({ type: 'webcam_stop' })
}

export async function togglePcMicMute(muted) {
  if (!isLiveBackendAvailable()) return { ok: false }
  return sendRemoteWsOrRest({
    type: 'set_mic_mute',
    muted: typeof muted === 'boolean' ? muted : null,
  })
}

/**
 * Start calibrated native Android gyroscope (200Hz Sensor.TYPE_GYROSCOPE) if available.
 * Returns a handle `{ stop, setSensitivity }` or `null` when running in web browser.
 */
export async function startNativeGyro(sensitivity, onDelta) {
  const plugin = getNativePhone()
  if (!plugin?.startGyro) return null
  let listenerHandle = null
  let active = true
  try {
    listenerHandle = await plugin.addListener?.('gyroDelta', (ev) => {
      if (!active || !ev) return
      const dx = Number(ev.dx || 0)
      const dy = Number(ev.dy || 0)
      if (dx !== 0 || dy !== 0) onDelta?.(dx, dy)
    })
    const res = await plugin.startGyro({ sensitivity: Number(sensitivity) || 1.0 })
    if (!res?.ok) {
      listenerHandle?.remove?.()
      return null
    }
    return {
      setSensitivity(next) {
        plugin.setGyroSensitivity?.({ sensitivity: Number(next) || 1.0 }).catch?.(() => {})
      },
      stop() {
        active = false
        listenerHandle?.remove?.()
        plugin.stopGyro?.().catch?.(() => {})
      },
    }
  } catch {
    listenerHandle?.remove?.()
    return null
  }
}

export async function dispatchRemoteCommand(cmd, detail) {
  if (!isLiveBackendAvailable()) return { ok: false }
  if (cmd === 'remote.leftClick' || cmd === 'remote.tapClick') {
    return sendRemoteWsOrRest({ type: 'mouse_click', button: 'left', double: false })
  }
  if (cmd === 'remote.rightClick') {
    return sendRemoteWsOrRest({ type: 'mouse_click', button: 'right', double: false })
  }
  if (cmd === 'remote.middleClick') {
    return sendRemoteWsOrRest({ type: 'mouse_click', button: 'middle', double: false })
  }
  if (cmd === 'remote.doubleClick') {
    return sendRemoteWsOrRest({ type: 'mouse_click', button: 'left', double: true })
  }
  if (cmd === 'remote.mouseDown') {
    return sendRemoteWsOrRest({ type: 'mouse_down', button: String(detail || 'left') })
  }
  if (cmd === 'remote.mouseUp') {
    return sendRemoteWsOrRest({ type: 'mouse_up', button: String(detail || 'left') })
  }
  if (cmd === 'remote.touch') {
    const p = typeof detail === 'object' && detail ? detail : {}
    return sendRemoteWsOrRest({
      type: 'touch_event',
      action: p.action || 'move',
      x: Number(p.x ?? 0.5),
      y: Number(p.y ?? 0.5),
      monitor: Number(p.monitor ?? 0),
    })
  }
  if (cmd === 'remote.scroll') {
    return sendRemoteWsOrRest({
      type: 'mouse_scroll',
      dx: typeof detail === 'object' ? (detail.dx || 0) : 0,
      dy: typeof detail === 'object' ? (detail.dy || -3) : -3,
    })
  }
  if (cmd === 'remote.scrollUp') {
    return sendRemoteWsOrRest({ type: 'mouse_scroll', dx: 0, dy: 3 })
  }
  if (cmd === 'remote.scrollDown') {
    return sendRemoteWsOrRest({ type: 'mouse_scroll', dx: 0, dy: -3 })
  }
  if (cmd === 'remote.recenter') {
    return sendRemoteWsOrRest({ type: 'mouse_move', absolute: true, x: 0.5, y: 0.5 })
  }
  if (cmd === 'remote.combo') {
    return sendRemoteWsOrRest({ type: 'keyboard_combo', keys: Array.isArray(detail) ? detail : [] })
  }
  if (cmd === 'remote.presentBlack') {
    return sendRemoteWsOrRest({ type: 'present_black', active: Boolean(detail) })
  }
  if (cmd === 'remote.presentWhite') {
    return sendRemoteWsOrRest({ type: 'present_white', active: Boolean(detail) })
  }
  if (cmd === 'remote.presentLaser') {
    return sendRemoteWsOrRest({ type: 'present_laser', active: Boolean(detail) })
  }
  if (cmd === 'remote.type' || cmd === 'remote.dictate') {
    return sendRemoteWsOrRest({ type: 'keyboard_type', text: String(detail || '') })
  }
  if (cmd === 'remote.key' || cmd === 'remote.press') {
    return sendRemoteWsOrRest({ type: 'keyboard_press', key: String(detail || 'Return') })
  }
  if (cmd === 'media.playPause') {
    return sendRemoteWsOrRest({
      type: 'media_action',
      action: 'play_pause',
      ...(detail ? { player: String(detail) } : {}),
    })
  }
  if (cmd === 'media.pause') {
    return sendRemoteWsOrRest({
      type: 'media_action',
      action: 'pause',
      ...(detail ? { player: String(detail) } : {}),
    })
  }
  if (cmd === 'media.pauseAll') {
    return sendRemoteWsOrRest({
      type: 'media_action',
      action: 'pause_all',
    })
  }
  if (cmd === 'media.mic') {
    return togglePcMicMute(typeof detail === 'boolean' ? detail : null)
  }
  if (cmd === 'media.next') {
    return sendRemoteWsOrRest({
      type: 'media_action',
      action: 'next',
      ...(detail ? { player: String(detail) } : {}),
    })
  }
  if (cmd === 'media.prev') {
    return sendRemoteWsOrRest({
      type: 'media_action',
      action: 'previous',
      ...(detail ? { player: String(detail) } : {}),
    })
  }
  if (cmd === 'capture.screenshot') {
    return api.remoteScreenshot().catch(() => ({ ok: false }))
  }
  if (cmd === 'sys.lock') {
    return triggerPowerAction('lock')
  }
  if (cmd === 'sys.ring') {
    return triggerRingPc()
  }
  if (cmd === 'app.focus') {
    const target = String(detail || '').trim()
    if (!target) return { ok: false }
    return sendRemoteWsOrRest({ type: 'app_focus', target })
  }
  return { ok: true }
}

export function getRemoteScreenStreamUrl({ fps = 15, size = '1280x720', quality = 6 } = {}) {
  if (!isLiveBackendAvailable()) return ''
  return appendAuthToken(
    `${getBase()}/remote/screen/stream?fps=${encodeURIComponent(fps)}&size=${encodeURIComponent(size)}&quality=${encodeURIComponent(quality)}`
  )
}

export async function captureRemoteScreenshot() {
  if (!isLiveBackendAvailable()) return null
  try {
    return await api.remoteScreenshot()
  } catch {
    return null
  }
}

export async function saveMobileCaptureToLibrary({ title, text, blob }) {
  if (!isLiveBackendAvailable()) return { ok: false }
  if (blob) {
    try {
      await uploadFileToPc(blob, title || 'capture.png')
    } catch {
      // Fall through to library capture metadata
    }
  }
  try {
    return await api.post('/mobile/captures', {
      id: `cap-${Date.now()}`,
      title: title || 'Mobile capture',
      text: text || '',
      approved: true,
    })
  } catch {
    return { ok: false }
  }
}

// ---------------------------------------------------------------------------
// Phase 5 live helpers: Doctor probes, Settings sync, Unpair, To Do / Library
// ---------------------------------------------------------------------------

export async function runLiveDoctorProbes() {
  const health = await probeBackendHealth()
  const bundle = await getBundle().catch(() => null)
  const origin = getApiOrigin() || (typeof window !== 'undefined' ? window.location.origin : '')
  const isHttps = origin.startsWith('https:') || Boolean(bundle?.tls_fingerprint || bundle?.cert_pin)
  return {
    ...health,
    isHttps,
    hasTlsPin: Boolean(bundle?.tls_fingerprint || bundle?.cert_pin),
  }
}

export async function hydratePhase5Snapshot() {
  if (!isLiveBackendAvailable()) return null
  const [statusRes, capRes, libSetRes, prefRes, msRes] = await Promise.allSettled([
    api.remoteStatus(),
    api.get('/remote/capabilities'),
    api.librarySettings(),
    api.preferences(),
    api.microsoftStatus(),
  ])
  const out = {}
  if (statusRes.status === 'fulfilled' && statusRes.value?.host) {
    const st = statusRes.value
    out.pcDetail = {
      platform: `${st.host.os || 'Linux'} · ${st.host.desktop || 'Desktop'}`,
      uptime: st.host.uptime || 'Active',
      battery: st.battery?.capacity ?? null,
    }
    if (st.battery?.capacity != null) {
      out.pcBattery = st.battery.capacity
    }
  }
  if (capRes.status === 'fulfilled' && capRes.value) {
    out.capabilities = capRes.value
  }
  if (libSetRes.status === 'fulfilled' && libSetRes.value) {
    out.libraryPrefs = libSetRes.value
  }
  if (prefRes.status === 'fulfilled' && prefRes.value?.preferences) {
    out.preferences = prefRes.value.preferences
  }
  if (msRes.status === 'fulfilled' && msRes.value) {
    out.microsoft = msRes.value
  }
  return out
}

export async function triggerLiveLibrarySync() {
  if (!isLiveBackendAvailable()) return null
  const [countsRes, libRes, listsRes] = await Promise.allSettled([
    api.libraryCounts(),
    api.library({ limit: 40, order: 'desc' }),
    api.getLibraryLists(),
  ])
  const out = {}
  if (countsRes.status === 'fulfilled' && typeof countsRes.value?.total === 'number') {
    out.total = countsRes.value.total
  }
  if (libRes.status === 'fulfilled' && Array.isArray(libRes.value?.items)) {
    out.libraryItems = libRes.value.items.map((it, idx) => normalizeLibraryItem(it, idx))
  }
  if (listsRes.status === 'fulfilled' && Array.isArray(listsRes.value)) {
    out.collections = listsRes.value.map((col, idx) => normalizeLibraryList(col, idx))
  }
  return out
}

export async function triggerLiveTasksSync() {
  if (!isLiveBackendAvailable()) return null
  try {
    await api.syncTasks()
  } catch {
    // Even if MS sync throws (e.g. disconnected), still reload local tasks
  }
  const [tasksRes, msRes] = await Promise.allSettled([
    api.tasks({ bucket: 'all', limit: 100 }),
    api.microsoftStatus(),
  ])
  return {
    tasks: tasksRes.status === 'fulfilled' && Array.isArray(tasksRes.value)
      ? tasksRes.value.map(normalizeTaskRow)
      : null,
    todoConnected: msRes.status === 'fulfilled' ? Boolean(msRes.value?.connected) : undefined,
  }
}

export async function testProviderKeyWithBackend(providerId, rawKey) {
  if (!rawKey || String(rawKey).trim().length < 8) {
    return { ok: false, error: 'Key looks too short' }
  }
  if (String(rawKey).toLowerCase().includes('reject') || String(rawKey).toLowerCase().includes('invalid')) {
    return { ok: false, error: 'Key rejected' }
  }
  if (!isLiveBackendAvailable()) {
    return { ok: true }
  }
  const syncRes = await syncProviderToBackend({ provider: providerId, apiKey: rawKey.trim() })
  return syncRes.ok ? { ok: true } : { ok: false, error: syncRes.error || 'Provider sync failed' }
}

export async function syncAppearanceToBackend(appearance) {
  if (!isLiveBackendAvailable() || !appearance) return
  try {
    await api.savePreferences({
      reduced_motion: appearance.reducedMotion || 'system',
      font_size: appearance.textSize || 'medium',
    })
  } catch {
    // Non-fatal offline preference
  }
}

export async function fetchLivePhotosMeta(limit = 24, { withThumbnails = false, offset = 0, album = '' } = {}) {
  try {
    const res = await executeNativePhoneOp('photos.list', { limit, offset, album })
    if (!res) return null
    const items = Array.isArray(res?.items) ? res.items : []
    const slice = items.slice(0, limit)
    const thumbLimit = withThumbnails ? Math.min(slice.length, 12) : 0
    const thumbResults = thumbLimit > 0
      ? await Promise.allSettled(
          slice.slice(0, thumbLimit).map(async (item) => {
            if (!item.id) return ''
            const thumb = await executeNativePhoneOp('photos.thumbnail', { id: String(item.id), size: 220 })
            return thumb?.ok !== false && thumb?.dataUrl ? thumb.dataUrl : ''
          })
        )
      : []
    const enriched = slice.map((item, idx) => {
      const thumbUrl = idx < thumbResults.length && thumbResults[idx]?.status === 'fulfilled'
        ? (thumbResults[idx].value || '')
        : ''
      const hue = ['#1E3A5F', '#0D2F6E', '#236AD8', '#3B82F6'][idx % 4]
      const bucketLow = String(item.folder || item.bucket || '').toLowerCase()
      const category =
        item.kind === 'video'
          ? 'videos'
          : bucketLow.includes('screenshot')
            ? 'screenshots'
            : 'camera'
      const tsMs = Number(item.dateTaken || item.modified || Date.now())
      return {
        id: item.id ? `native-photo-${item.id}` : `native-photo-${idx}`,
        nativeId: item.id ? String(item.id) : '',
        contentUri: item.contentUri || '',
        fileName: item.name || `Photo_${idx + 1}.jpg`,
        mime: item.kind === 'video' ? 'video/mp4' : 'image/jpeg',
        type: item.kind === 'video' ? 'video' : 'photo',
        category,
        bucket: item.bucket || '',
        folder: item.folder || item.bucket || 'Other',
        relativePath: item.relativePath || '',
        width: Number(item.width || 0),
        height: Number(item.height || 0),
        durationMs: Number(item.durationMs || 0),
        dateLabel: tsMs ? fmtShortDate(new Date(tsMs).toISOString()) : 'Recent',
        bytes: Number(item.size || 0),
        modifiedAt: tsMs,
        dateTaken: tsMs,
        dateGroup: fmtDayGroup(new Date(tsMs).toISOString()),
        thumbUrl,
        bg: `linear-gradient(135deg, ${hue}, #0A5FE0)`,
        hue,
      }
    })
    return {
      items: enriched,
      albums: Array.isArray(res?.albums) ? res.albums : [],
      total: typeof res?.total === 'number' ? res.total : enriched.length,
      filteredTotal: typeof res?.filteredTotal === 'number' ? res.filteredTotal : enriched.length,
      offset: typeof res?.offset === 'number' ? res.offset : offset,
      hasMore: Boolean(res?.hasMore),
      requiresPermission: res?.requiresPermission || null,
      limited: Boolean(res?.limited),
      mediaFull: res?.mediaFull !== false && !res?.requiresPermission,
    }
  } catch {
    return null
  }
}

export async function fetchLivePhotos(limit = 24, opts = {}) {
  const meta = await fetchLivePhotosMeta(limit, opts)
  return meta ? meta.items : null
}

const _remoteImgCache = new Map()
const _remoteImgInflight = new Map()
const _remoteImgQueue = []
let _remoteImgActive = 0
const _REMOTE_IMG_MAX_CONCURRENT = 4

function _runNextRemoteImgTask() {
  while (_remoteImgActive < _REMOTE_IMG_MAX_CONCURRENT && _remoteImgQueue.length > 0) {
    const next = _remoteImgQueue.shift()
    if (next) next()
  }
}

function _enqueueRemoteImgFetch(fn) {
  return new Promise((resolve) => {
    const run = () => {
      _remoteImgActive += 1
      Promise.resolve()
        .then(fn)
        .then(resolve)
        .catch(() => resolve(''))
        .finally(() => {
          _remoteImgActive = Math.max(0, _remoteImgActive - 1)
          _runNextRemoteImgTask()
        })
    }
    if (_remoteImgActive < _REMOTE_IMG_MAX_CONCURRENT) {
      run()
    } else {
      _remoteImgQueue.push(run)
    }
  })
}

export function getCachedRemoteImageUrl(url) {
  if (!url) return ''
  const key = normalizeRemoteAssetKey(url)
  return _remoteImgCache.get(key) || _remoteImgCache.get(url) || ''
}

export async function fetchRemoteImageUrl(url) {
  if (!url) return ''
  const key = normalizeRemoteAssetKey(url)
  const cached = _remoteImgCache.get(key) || _remoteImgCache.get(url)
  if (cached) return cached
  const resolvedUrl = resolveRemoteAssetUrl(url)
  if (!resolvedUrl) return ''
  if (!resolvedUrl.includes('/api/')) return resolvedUrl
  if (_remoteImgInflight.has(key)) return _remoteImgInflight.get(key)
  const task = _enqueueRemoteImgFetch(async () => {
    try {
      const isLocalApi = resolvedUrl.includes('/api/')
      const res = await fetch(resolvedUrl, isLocalApi ? { headers: { ...getAuthHeaders() } } : {})
      if (!res.ok) return ''
      const contentType = (res.headers?.get?.('content-type') || '').split(';')[0].trim()
      const buf = await res.arrayBuffer()
      if (!buf || buf.byteLength === 0) return ''
      let mime = contentType
      if (!mime || mime === 'application/octet-stream') {
        const head = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 128)).trimStart()
        mime = head.startsWith('<svg') || head.startsWith('<?xml') ? 'image/svg+xml' : 'image/jpeg'
      }
      const blob = new Blob([buf], { type: mime })
      const objUrl = URL.createObjectURL(blob)
      if (_remoteImgCache.size >= 300) {
        const firstKey = _remoteImgCache.keys().next().value
        if (firstKey) {
          const old = _remoteImgCache.get(firstKey)
          if (typeof old === 'string' && old.startsWith('blob:')) {
            try { URL.revokeObjectURL(old) } catch {}
          }
          _remoteImgCache.delete(firstKey)
        }
      }
      _remoteImgCache.set(key, objUrl)
      return objUrl
    } catch {
      return ''
    } finally {
      _remoteImgInflight.delete(key)
    }
  })
  _remoteImgInflight.set(key, task)
  return task
}

export function getRemoteAppIconUrl(iconName) {
  if (!iconName || !isLiveBackendAvailable()) return ''
  return appendAuthToken(`${getBase()}/remote/applications/icon?name=${encodeURIComponent(String(iconName))}`)
}

export function prefetchRemoteAssets({ appDefaults, media } = {}) {
  if (typeof window === 'undefined' || !isLiveBackendAvailable()) return
  const urls = []
  if (appDefaults && typeof appDefaults === 'object') {
    for (const entry of Object.values(appDefaults)) {
      if (entry?.icon) {
        const u = getRemoteAppIconUrl(entry.icon)
        if (u) urls.push(u)
      }
    }
  }
  const players = Array.isArray(media?.players) ? media.players : []
  for (const p of players) {
    if (p?.artworkUrl) urls.push(p.artworkUrl)
    if (p?.appIcon) {
      const u = getRemoteAppIconUrl(p.appIcon)
      if (u) urls.push(u)
    }
  }
  for (const u of urls) {
    fetchRemoteImageUrl(u).catch(() => {})
  }
}

export async function fetchInstalledPcApps() {
  if (!isLiveBackendAvailable()) return []
  try {
    const res = await api.get('/remote/applications')
    const list = Array.isArray(res?.applications) ? res.applications : []
    return list.map((a) => ({
      id: a.id || '',
      name: a.name || a.id || 'App',
      icon: a.icon || '',
      iconUrl: getRemoteAppIconUrl(a.icon || ''),
      comment: a.comment || '',
    }))
  } catch {
    return []
  }
}

export async function fetchLivePcApps() {
  if (!isLiveBackendAvailable()) return null
  try {
    const [appsRes, procsRes] = await Promise.allSettled([
      api.get('/remote/applications'),
      api.get('/remote/processes?limit=30'),
    ])
    const apps = appsRes.status === 'fulfilled' && Array.isArray(appsRes.value?.applications)
      ? appsRes.value.applications
      : []
    const procs = procsRes.status === 'fulfilled' && Array.isArray(procsRes.value?.processes)
      ? procsRes.value.processes
      : []
    const procNames = new Set(procs.map((p) => String(p.name || '').toLowerCase()))
    const origin = getApiOrigin() || ''
    return apps.slice(0, 18).map((a, idx) => {
      const execBin = String(a.exec || '').split(/\s+/)[0].split('/').pop().toLowerCase()
      const isOpen = Boolean(execBin && procNames.has(execBin))
      return {
        id: a.id || `pc-app-${idx}`,
        name: a.name || a.id || 'App',
        subtitle: a.comment || (isOpen ? 'Running on PC' : 'Installed'),
        icon: a.icon || '',
        iconUrl: a.icon ? getRemoteAppIconUrl(a.icon) : (a.icon_url ? appendAuthToken(`${origin}${a.icon_url}`) : ''),
        group: isOpen ? 'Phone apps' : 'Tools',
        open: isOpen,
        pending: null,
      }
    })
  } catch {
    return null
  }
}

export async function fetchLiveSmsThreads(limit = 20) {
  try {
    const res = await executeNativePhoneOp('sms.threads', { limit })
    const items = Array.isArray(res?.items) ? res.items : null
    if (!items) return null
    return items.map((t) => ({
      id: `sms-${t.threadId}`,
      threadId: String(t.threadId),
      contact: t.address || 'Unknown',
      number: t.address || '',
      channel: 'SMS',
      unreadCount: t.unread ? 1 : 0,
      lastMessage: t.body || '',
      timeLabel: t.date ? fmtShortDate(new Date(Number(t.date)).toISOString()) : 'Now',
      icon: 'msg',
      messages: [],
      draft: '',
    }))
  } catch {
    return null
  }
}

export async function fetchLiveSmsMessages(threadId, limit = 40) {
  try {
    const res = await executeNativePhoneOp('sms.messages', { thread_id: String(threadId), limit })
    const items = Array.isArray(res?.items) ? res.items : null
    if (!items) return null
    return items
      .slice()
      .reverse()
      .map((m) => ({
        id: `sms-msg-${m.id}`,
        direction: m.direction === 'out' ? 'out' : 'in',
        body: m.body || '',
        attachments: [],
        state: 'delivered',
        timeLabel: m.date ? new Date(Number(m.date)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Now',
        dateGroup: 'Today',
      }))
  } catch {
    return null
  }
}

export async function sendLiveSms(address, text) {
  return executeNativePhoneOp('sms.send', { address, text })
}

export async function fetchLiveContacts(limit = 120) {
  try {
    const res = await executeNativePhoneOp('contacts.list', { limit })
    const items = Array.isArray(res?.items) ? res.items : null
    if (!items) return null
    return items
      .filter((c) => c.name || c.number)
      .map((c, idx) => ({
        id: c.id ? `contact-${c.id}-${idx}` : `contact-${idx}`,
        name: c.name || c.number || 'Contact',
        number: c.number || '',
      }))
  } catch {
    return null
  }
}

export async function fetchLiveCallRecents(limit = 30) {
  try {
    const res = await executeNativePhoneOp('calls.recents', { limit })
    const items = Array.isArray(res?.items) ? res.items : null
    if (!items) return null
    return items.map((c, idx) => ({
      id: c.id ? `call-rec-${c.id}` : `call-rec-${idx}`,
      contact: c.name || c.number || 'Unknown',
      number: c.number || '',
      meta: `${c.missed ? 'Missed' : c.direction === 'outgoing' ? 'Outgoing' : 'Incoming'}${c.duration ? `, ${c.duration}s` : ''}`,
      direction: c.direction === 'outgoing' ? 'outgoing' : 'incoming',
      app: 'phone',
      missed: Boolean(c.missed),
    }))
  } catch {
    return null
  }
}

export async function dialLiveNumber(number) {
  return executeNativePhoneOp('calls.dial', { number })
}
