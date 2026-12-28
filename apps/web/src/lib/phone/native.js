/**
 * The native phone bridge, as the companion app sees it.
 *
 * The Capacitor plugin owns the queue and the HTTP calls: it polls
 * `/api/phone/commands/next`, runs the operation (ring, clipboard, a
 * notification reply), and posts the answer back. This module only configures
 * it with the pairing the app already holds and exposes one call for the UI.
 *
 * There is no second transport here on purpose. The token in the sync identity
 * is the same token the backend maps to the `phone` permission, and the host
 * URL is the one pairing wrote down.
 */

import { Capacitor, registerPlugin } from '@capacitor/core'
import { identity } from '../sync/client.js'
import { isNativeMobile } from '../credentials.js'
import { safeStorage } from '../storage.js'
import { ensureLinkTunnel, getCachedTunnelUrl } from './link.js'

const NativePhone = registerPlugin('NativePhone')

export function isNativePhone() {
  return isNativeMobile() && Capacitor.getPlatform() === 'android'
}

export function nativePhone() {
  return isNativePhone() ? NativePhone : null
}

export async function capabilities() {
  if (!isNativePhone()) return null
  try {
    return await NativePhone.getCapabilities()
  } catch {
    return null
  }
}

/** Point the plugin at the host it was paired with and start the poll loop. */
export async function startRelay({ activeHost = '', tunnelUrl: explicitTunnel = '', skipTunnel = false } = {}) {
  if (!isNativePhone()) return { started: false, reason: 'not-native' }
  const held = identity()
  const tunnelRes = (explicitTunnel || skipTunnel)
    ? { tunnelUrl: explicitTunnel }
    : await ensureLinkTunnel(held?.linkEndpointId || '')
  const tunnelUrl = String(tunnelRes?.tunnelUrl || getCachedTunnelUrl() || '').replace(/\/+$/, '')
  const preferredHost = String(activeHost || '').replace(/\/+$/, '')
  const hostUrl = preferredHost || String(safeStorage.getItem('amethyst.pc_host') || held?.hostUrl || tunnelUrl || '').replace(/\/+$/, '')
  let hosts = Array.isArray(held?.hosts) ? held.hosts : []
  if (hosts.length === 0) {
    try {
      const stored = JSON.parse(safeStorage.getItem('amethyst.pc_hosts') || '[]')
      if (Array.isArray(stored)) hosts = stored
    } catch {}
  }
  const token = held?.token || ''
  if ((!hostUrl && !tunnelUrl) || !token) return { started: false, reason: 'not-paired' }
  try {
    await NativePhone.configure({ hostUrl: hostUrl || tunnelUrl, hosts, tunnelUrl, token })
    await NativePhone.start()
    return { started: true, hostUrl: hostUrl || tunnelUrl, tunnelUrl }
  } catch (error) {
    return { started: false, reason: error?.message || 'configure-failed' }
  }
}

export async function stopRelay({ clearConfig = false } = {}) {
  if (!isNativePhone()) return
  try {
    await NativePhone.stop({ clearConfig })
  } catch {
    // Already stopped.
  }
}

/** Run one operation locally without going through the queue. */
export async function execute(op, payload = {}) {
  if (!isNativePhone()) throw new Error('Native phone features need the Amethyst Android app')
  return NativePhone.execute({ op, payload })
}

export async function openPermission(which) {
  if (!isNativePhone()) return
  await NativePhone.openPermission({ which })
}

export async function getCameraCapabilities(facing = 'back') {
  if (!isNativePhone()) return null
  try {
    return await NativePhone.getCameraCapabilities({ facing })
  } catch {
    return null
  }
}

export async function startNativeWebcam(options = {}) {
  if (!isNativePhone()) return { ok: false }
  try {
    return await NativePhone.startNativeWebcam(options)
  } catch {
    return { ok: false }
  }
}

export async function updateNativeWebcam(options = {}) {
  if (!isNativePhone()) return { ok: false }
  try {
    return await NativePhone.updateNativeWebcam(options)
  } catch {
    return { ok: false }
  }
}

export async function stopNativeWebcam() {
  if (!isNativePhone()) return { ok: false }
  try {
    return await NativePhone.stopNativeWebcam()
  } catch {
    return { ok: false }
  }
}

export async function addNativePhoneListener(eventName, handler) {
  if (!isNativePhone() || !eventName || typeof handler !== 'function') return () => {}
  try {
    const handle = await NativePhone.addListener(eventName, handler)
    return () => {
      handle?.remove?.().catch?.(() => {})
    }
  } catch {
    return () => {}
  }
}

export async function addPermissionListener(handler) {
  if (!isNativePhone() || typeof handler !== 'function') return () => {}
  const unsubs = await Promise.all([
    addNativePhoneListener('permissionsChanged', (payload) => handler({ source: 'native', permissions: payload })),
    addNativePhoneListener('permissionsUpdated', (payload) => handler({ source: 'backend', ...(payload || {}) })),
  ])
  return () => {
    for (const fn of unsubs) {
      try { fn() } catch {}
    }
  }
}
