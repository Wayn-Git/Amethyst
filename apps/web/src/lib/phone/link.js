/**
 * JS wrapper for the native AmethystLink Capacitor plugin (`iroh` QUIC tunnel).
 */

import { Capacitor, registerPlugin } from '@capacitor/core'
import { safeStorage } from '../storage.js'

const AmethystLink = registerPlugin('AmethystLink')
const LINK_ENDPOINT_KEY = 'amethyst.pc_link_endpoint_id'
const LINK_TUNNEL_URL_KEY = 'amethyst.link.tunnel_url'

let cachedTunnelUrl = ''
let cachedStatus = null
let _tunnelStartInFlight = null

export function isNativeLinkAvailable() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export function getSavedPcEndpointId() {
  return String(safeStorage.getItem(LINK_ENDPOINT_KEY) || '').trim()
}

export function setSavedPcEndpointId(endpointId) {
  const clean = String(endpointId || '').trim()
  if (clean) {
    safeStorage.setItem(LINK_ENDPOINT_KEY, clean)
  } else {
    safeStorage.removeItem(LINK_ENDPOINT_KEY)
  }
}

export function getCachedTunnelUrl() {
  return cachedTunnelUrl
}

export function getCachedTunnelStatus() {
  return cachedStatus
}

export async function getDeviceLinkEndpointId() {
  if (!isNativeLinkAvailable()) return ''
  try {
    const res = await AmethystLink.getEndpointId()
    return res?.available ? String(res.endpointId || '').trim() : ''
  } catch {
    return ''
  }
}

export async function ensureLinkTunnel(pcEndpointId = '') {
  if (!isNativeLinkAvailable()) return { ok: false, available: false, tunnelUrl: '' }
  const target = String(pcEndpointId || getSavedPcEndpointId()).trim()
  if (!target) return { ok: false, available: true, tunnelUrl: '' }
  if (pcEndpointId) setSavedPcEndpointId(target)
  if (_tunnelStartInFlight) return _tunnelStartInFlight

  _tunnelStartInFlight = (async () => {
    try {
      const current = await AmethystLink.getStatus()
      if (current?.running && current?.tunnelUrl && current?.pcEndpointId === target) {
        cachedTunnelUrl = current.tunnelUrl
        cachedStatus = current
        safeStorage.setItem(LINK_TUNNEL_URL_KEY, current.tunnelUrl)
        return current
      }
      const started = await AmethystLink.startTunnel({ pcEndpointId: target })
      if (started?.ok && started?.tunnelUrl) {
        cachedTunnelUrl = started.tunnelUrl
        cachedStatus = started
        safeStorage.setItem(LINK_TUNNEL_URL_KEY, started.tunnelUrl)
      } else {
        cachedTunnelUrl = ''
        safeStorage.removeItem(LINK_TUNNEL_URL_KEY)
      }
      return started
    } catch {
      return { ok: false, available: false, tunnelUrl: '' }
    } finally {
      _tunnelStartInFlight = null
    }
  })()
  return _tunnelStartInFlight
}

export async function refreshLinkStatus() {
  if (!isNativeLinkAvailable()) return null
  try {
    const st = await AmethystLink.getStatus()
    cachedStatus = st
    cachedTunnelUrl = st?.running && st?.tunnelUrl ? st.tunnelUrl : ''
    if (cachedTunnelUrl) {
      safeStorage.setItem(LINK_TUNNEL_URL_KEY, cachedTunnelUrl)
    }
    return st
  } catch {
    return null
  }
}

export async function stopLinkTunnel() {
  cachedTunnelUrl = ''
  cachedStatus = null
  safeStorage.removeItem(LINK_TUNNEL_URL_KEY)
  if (!isNativeLinkAvailable()) return
  try {
    await AmethystLink.stopTunnel()
  } catch {
    // ignore
  }
}

export async function addLinkNetworkListener(handler) {
  if (!isNativeLinkAvailable() || typeof handler !== 'function') return () => {}
  try {
    const handle = await AmethystLink.addListener('networkChanged', handler)
    return () => {
      handle?.remove?.().catch?.(() => {})
    }
  } catch {
    return () => {}
  }
}

