import { api, getAuthHeaders, appendAuthToken } from '../api.js'
import { initializeCredentials, isNativeMobile } from '../lib/credentials.js'
import { getCachedTunnelUrl } from '../lib/phone/link.js'
import { safeStorage } from '../lib/storage.js'
import { resolvePlayableMediaUrl } from './socialExtractor.js'
import { getResolvedBase } from './views/MobileLibrary.jsx'

function resolveHostRoot() {
  const hostBase = getResolvedBase?.()
  if (hostBase) return hostBase.replace(/\/+$/, '')
  const apiBase = api?.getBase?.() || ''
  return apiBase.replace(/\/api\/?$/, '').replace(/\/+$/, '')
}

function toAbsoluteBackendUrl(itemId, candidateUrl) {
  const cleanUrl = String(candidateUrl || '').trim()
  if (!cleanUrl) return null
  if (/^https?:\/\//i.test(cleanUrl)) return cleanUrl
  if (cleanUrl.startsWith('/api/')) {
    const root = resolveHostRoot()
    if (root) return appendAuthToken(`${root}${cleanUrl}`)
    return itemId && api?.mediaUrl && cleanUrl.includes('/media') ? api.mediaUrl(itemId) : null
  }
  return null
}

function buildBackendMediaUrl(itemId, overrideRoot = '') {
  if (!itemId) return null
  const root = (overrideRoot || resolveHostRoot()).replace(/\/+$/, '')
  if (root) {
    const apiBase = root.endsWith('/api') ? root : `${root}/api`
    return appendAuthToken(`${apiBase}/library/${itemId}/media`)
  }
  return api?.mediaUrl ? api.mediaUrl(itemId) : null
}

/**
 * Shared direct-video resolver for VideoDetailScreen and RecipeScreen.
 * Prefers local cached `/api/library/{id}/media` (converted to an absolute,
 * token-bearing URL for Capacitor WebView) over external CDN URLs that expire.
 */
export function resolveInitialMobileVideoUrl(item) {
  if (!item) return null
  const hasCachedMedia = Boolean(
    item.has_media ||
    (item.media_path && /\.(mp4|webm|mov)(\?|$)/i.test(item.media_path))
  )
  if (hasCachedMedia && item.id) {
    const backendUrl = buildBackendMediaUrl(item.id)
    if (backendUrl) return backendUrl
  }

  for (const raw of [item.video_url, item.videoUrl, item.media_url, item.mediaUrl]) {
    if (!raw) continue
    if (String(raw).startsWith('/api/library/') && item.id) {
      const abs = toAbsoluteBackendUrl(item.id, raw)
      if (abs) return abs
      continue
    }
    return raw
  }

  let resList = item.resources
  if (typeof resList === 'string') {
    try { resList = JSON.parse(resList) } catch {}
  }
  const directRes = (Array.isArray(resList) ? resList : []).find(
    (r) =>
      r &&
      (r.type === 'video' ||
        r.type === 'mp4' ||
        (typeof (r.url || r.remote_url) === 'string' &&
          /\.(mp4|webm|mov)(\?|$)/i.test(r.url || r.remote_url)))
  )
  if (directRes) {
    return (
      toAbsoluteBackendUrl(item.id, directRes.remote_url || directRes.url) ||
      directRes.remote_url ||
      directRes.url
    )
  }
  if (item.url && /\.(mp4|webm|mov)(\?|$)/i.test(item.url)) return item.url
  return null
}

async function probeMediaEndpoint(url, timeoutMs) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { ...getAuthHeaders(), Range: 'bytes=0-1' },
      signal: ctrl?.signal,
    })
    const ctype = String(resp.headers?.get?.('content-type') || '').toLowerCase()
    return (resp.ok || resp.status === 206) && !ctype.includes('text/html')
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Shared mobile stream resolver for VideoDetailScreen and RecipeScreen.
 * Prefers the paired PC backend `/api/library/{id}/media` endpoint (with USB ADB
 * 127.0.0.1:8000 fallback when LAN IP is unreachable) and falls back to
 * client-side social extractors only when backend extraction fails.
 */
export async function resolveMobileVideoStream(item) {
  if (item?.id) {
    await initializeCredentials().catch(() => {})
    const candidates = []
    const primaryUrl = buildBackendMediaUrl(item.id)
    if (primaryUrl) candidates.push({ url: primaryUrl, isAdbFallback: false })
    const tunnelOrigin = isNativeMobile() ? getCachedTunnelUrl().replace(/\/+$/, '') : ''
    if (tunnelOrigin && (!primaryUrl || !primaryUrl.startsWith(tunnelOrigin))) {
      const tunnelUrl = buildBackendMediaUrl(item.id, tunnelOrigin)
      if (tunnelUrl) candidates.push({ url: tunnelUrl, isAdbFallback: false })
    }
    if (isNativeMobile() && (!primaryUrl || !primaryUrl.startsWith('http://127.0.0.1:8000'))) {
      const adbUrl = buildBackendMediaUrl(item.id, 'http://127.0.0.1:8000')
      if (adbUrl) candidates.push({ url: adbUrl, isAdbFallback: true })
    }

    for (const cand of candidates) {
      try {
        const timeoutMs = cand.isAdbFallback ? 12000 : 35000
        const ok = await probeMediaEndpoint(cand.url, timeoutMs)
        if (ok) {
          if (cand.isAdbFallback) {
            try { safeStorage.setItem('amethyst.pc_host', 'http://127.0.0.1:8000') } catch {}
          }
          return cand.url
        }
      } catch {
        // Try next candidate or client-side extractor
      }
    }
  }
  return resolvePlayableMediaUrl(item)
}
