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

/**
 * Remove stale URL/duplicate tombstones when the authoritative server still holds live items
 * (and no pending local delete targets that item). Prevents deleting an old duplicate from
 * permanently hiding the surviving server item on the same URL.
 */
export function reconcileTombstonesWithServer(serverItems = [], pendingDeletes = []) {
  try {
    const raw = safeStorage.getItem(TOMBSTONES_STORAGE_KEY)
    if (!raw) return false
    const tombstones = JSON.parse(raw)
    if (!tombstones || typeof tombstones !== 'object') return false
    const pendingIds = new Set(
      (Array.isArray(pendingDeletes) ? pendingDeletes : [])
        .map((j) => (j?.id != null ? String(j.id) : j?.backendId != null ? String(j.backendId) : ''))
        .filter(Boolean)
    )
    const pendingUrls = new Set(
      (Array.isArray(pendingDeletes) ? pendingDeletes : [])
        .map((j) => (j?.url ? String(j.url) : ''))
        .filter(Boolean)
    )
    let changed = false
    for (const srv of Array.isArray(serverItems) ? serverItems : []) {
      if (!srv) continue
      const sid = srv.id != null ? String(srv.id) : ''
      const surl = srv.url || ''
      if (sid && pendingIds.has(sid)) continue
      if (surl && pendingUrls.has(surl)) continue
      if (sid && Object.prototype.hasOwnProperty.call(tombstones, sid)) {
        delete tombstones[sid]
        changed = true
      }
      if (surl) {
        if (Object.prototype.hasOwnProperty.call(tombstones, surl)) {
          delete tombstones[surl]
          changed = true
        }
        const h = computeItemHash(surl)
        if (h && Object.prototype.hasOwnProperty.call(tombstones, h)) {
          delete tombstones[h]
          changed = true
        }
      }
    }
    if (changed) {
      safeStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(tombstones))
    }
    return changed
  } catch {
    return false
  }
}

