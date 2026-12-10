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
export async function startRelay() {
  if (!isNativePhone()) return { started: false, reason: 'not-native' }
  const held = identity()
  const hostUrl = String(held?.hostUrl || '').replace(/\/+$/, '')
  const token = held?.token || ''
  if (!hostUrl || !token) return { started: false, reason: 'not-paired' }
  try {
    await NativePhone.configure({ hostUrl, token })
    await NativePhone.start()
    return { started: true, hostUrl }
  } catch (error) {
    return { started: false, reason: error?.message || 'configure-failed' }
  }
}

export async function stopRelay() {
  if (!isNativePhone()) return
  try {
    await NativePhone.stop()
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
