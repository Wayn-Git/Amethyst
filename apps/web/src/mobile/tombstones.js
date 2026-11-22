import { safeStorage } from '../lib/storage.js'
import { computeItemHash } from './driveSync.js'

export const TOMBSTONES_STORAGE_KEY = 'amethyst_tombstones'

/**
 * Check if an item has been tombstoned (deleted) to prevent resurrection.
 */
export function isTombstoned(id, url) {
  try {
    const raw = safeStorage.getItem(TOMBSTONES_STORAGE_KEY)
    if (!raw) return false
    const tombstones = JSON.parse(raw)
    if (id && tombstones[String(id)]) return true
    if (url) {
      if (tombstones[url]) return true
      const hash = computeItemHash(url)
      if (tombstones[hash]) return true
    }
    return false
  } catch {
    return false
  }
}

/**
 * Record a tombstone for a deleted item by ID, URL, and hash.
 */
export function recordTombstone(id, url) {
  try {
    const raw = safeStorage.getItem(TOMBSTONES_STORAGE_KEY)
    const tombstones = raw ? JSON.parse(raw) : {}
    const now = new Date().toISOString()
    if (id) tombstones[String(id)] = now
    if (url) {
      tombstones[url] = now
      tombstones[computeItemHash(url)] = now
    }
    safeStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(tombstones))
  } catch (err) {
    console.warn('[Tombstone] Failed to record:', err)
  }
}

/**
 * Clear a tombstone on user undo.
 */
export function clearTombstone(id, url) {
  try {
    const raw = safeStorage.getItem(TOMBSTONES_STORAGE_KEY)
    if (!raw) return
    const tombstones = JSON.parse(raw)
    if (id) delete tombstones[String(id)]
    if (url) {
      delete tombstones[url]
      delete tombstones[computeItemHash(url)]
    }
    safeStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(tombstones))
  } catch (err) {
    console.warn('[Tombstone] Failed to clear:', err)
  }
}

