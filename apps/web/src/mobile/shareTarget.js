import { Capacitor, registerPlugin } from '@capacitor/core'
import { App } from '@capacitor/app'
import { enqueueShare, processQueue, reloadShareQueue, setExternalProcessingGuard } from './shareQueue.js'
import { requestTabSwitch } from './tabNav.js'

export const ShareTarget = registerPlugin('ShareTarget')

let initialized = false
let notificationPermissionRequested = false
let workerRunningCached = false

export function _resetShareTargetForTest() {
  initialized = false
  notificationPermissionRequested = false
  workerRunningCached = false
}

/**
 * Query native ShareSaveService running state and cache it for synchronous queue guards.
 */
export async function refreshWorkerRunningState() {
  try {
    const plugin = getShareTargetPlugin()
    if (typeof plugin?.isWorkerRunning === 'function') {
      const res = await plugin.isWorkerRunning()
      workerRunningCached = Boolean(res?.running)
      return workerRunningCached
    }
  } catch {
    // Non-blocking if plugin or method unavailable
  }
  workerRunningCached = false
  return false
}

function getShareTargetPlugin() {
  if (typeof window !== 'undefined' && window?.Capacitor?.Plugins?.ShareTarget) {
    return window.Capacitor.Plugins.ShareTarget
  }
  return ShareTarget
}

function getAppPlugin() {
  if (typeof window !== 'undefined' && window?.Capacitor?.Plugins?.App) {
    return window.Capacitor.Plugins.App
  }
  if (typeof document !== 'undefined') {
    return App
  }
  return null
}

function isNativeRuntime() {
  if (typeof window !== 'undefined' && typeof window?.Capacitor?.isNativePlatform === 'function') {
    return Boolean(window.Capacitor.isNativePlatform())
  }
  return Capacitor.isNativePlatform()
}

/**
 * Build a clean share text payload from Android Intent extras (TEXT, SUBJECT, title).
 */
export function buildSharedPayload(item) {
  if (!item || typeof item !== 'object') return ''
  const text = typeof item.text === 'string' ? item.text.trim() : ''
  const extraTitle = (typeof item.subject === 'string' && item.subject.trim())
    ? item.subject.trim()
    : (typeof item.title === 'string' ? item.title.trim() : '')

  if (!text) return extraTitle
  if (!extraTitle || text.toLowerCase().includes(extraTitle.toLowerCase())) {
    return text
  }
  return `${extraTitle}\n${text}`
}

function extractOpenItemId(res) {
  const raw =
    typeof res === 'string'
      ? res
      : (res?.itemId || res?.openItemId || res?.value || '')
  return typeof raw === 'string' ? raw.trim() : (raw != null ? String(raw).trim() : '')
}

/**
 * Check for incoming share intent and enqueue if found.
 */
export async function checkIncomingShare() {
  try {
    const plugin = getShareTargetPlugin()
    const item = await plugin?.getSharedItem?.()
    const payload = buildSharedPayload(item)
    if (payload) {
      await enqueueShare(payload, {
        title: (item.subject || item.title || '').trim(),
      })
      requestTabSwitch('library', { resetFilters: true })
      await Promise.resolve(plugin?.clearSharedItem?.()).catch(() => {})
      return item
    }
  } catch {
    // Non-blocking if plugin not registered (e.g. running in browser)
  }
  return null
}

/**
 * Check for a notification deep-open target (openItemId) and switch to Library.
 */
export async function checkOpenItemTarget() {
  try {
    const plugin = getShareTargetPlugin()
    const res = await plugin?.getOpenItemId?.()
    const itemId = extractOpenItemId(res)
    if (itemId) {
      await Promise.resolve(plugin?.clearOpenItemId?.()).catch(() => {})
      requestTabSwitch('library', { openItemId: itemId })
      return itemId
    }
  } catch {
    // Non-blocking if plugin not registered (e.g. running in browser)
  }
  return null
}

/**
 * Request Android 13+ POST_NOTIFICATIONS runtime permission once per session.
 */
export async function requestNotificationPermissionIfNeeded() {
  if (notificationPermissionRequested) return null
  if (!isNativeRuntime()) return null
  const plugin = getShareTargetPlugin()
  if (typeof plugin?.ensureNotificationPermission !== 'function') return null
  notificationPermissionRequested = true
  try {
    return await plugin.ensureNotificationPermission()
  } catch {
    return null
  }
}

/**
 * Initialize native share target listeners and app state monitors.
 */
export function initShareTarget() {
  if (initialized) return
  initialized = true

  setExternalProcessingGuard(() => workerRunningCached)
  refreshWorkerRunningState().catch(() => {})

  // 1. Check intents immediately on startup
  checkIncomingShare().catch(() => {})
  checkOpenItemTarget().catch(() => {})

  // 2. Listen for runtime shares and notification deep-opens while app is open / backgrounded
  try {
    const plugin = getShareTargetPlugin()
    Promise.resolve(
      plugin.addListener('shareReceived', async (item) => {
        const payload = buildSharedPayload(item)
        if (payload) {
          await enqueueShare(payload, {
            title: (item.subject || item.title || '').trim(),
          })
          requestTabSwitch('library', { resetFilters: true })
          await Promise.resolve(plugin.clearSharedItem?.()).catch(() => {})
        }
      })
    ).catch(() => {})
    Promise.resolve(
      plugin.addListener('openItemRequested', async (data) => {
        const itemId = extractOpenItemId(data)
        if (itemId) {
          await Promise.resolve(plugin.clearOpenItemId?.()).catch(() => {})
          requestTabSwitch('library', { openItemId: itemId })
        } else {
          await checkOpenItemTarget().catch(() => {})
        }
      })
    ).catch(() => {})
  } catch {
    // Web environment without native plugin
  }

  // 3. Listen for app foregrounding to re-check intents, refresh library, and resume queue
  try {
    const appPlugin = getAppPlugin()
    if (appPlugin?.addListener) {
      Promise.resolve(
        appPlugin.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            checkIncomingShare().catch(() => {})
            checkOpenItemTarget().catch(() => {})
            refreshWorkerRunningState()
              .then(() => {
                reloadShareQueue()
                return processQueue()
              })
              .catch(() => {})
            try {
              window.dispatchEvent(new CustomEvent('amethyst:library:refresh'))
            } catch {}
          }
        })
      ).catch(() => {})
    }
  } catch {
    // Web environment
  }
}
