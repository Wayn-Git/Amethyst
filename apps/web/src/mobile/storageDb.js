/**
/**
 * IndexedDB storage layer for Amethyst Mobile.
 *
 * Avoids WebView 5MB localStorage quota limits by storing:
 * 1. saved_items (local captures, pending/enriching/ready)
 * 2. cached_library (PC/Drive synced library snapshot)
 * 3. thumbnails (base64 or blob image cache)
 *
 * Automatically evicts legacy localStorage `amethyst.thumb_*` keys on boot,
 * freeing 4.5+ MB of blocked quota.
 */

import { safeStorage } from '../lib/storage.js'

const DB_NAME = 'amethyst_mobile_db'
const DB_VERSION = 1
const MIGRATION_FLAG = 'amethyst.idb_migrated_v1'

let dbInstance = null
let dbPromise = null

export function openStorageDb() {
  if (dbInstance) return Promise.resolve(dbInstance)
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      console.warn('[storageDb] IndexedDB unavailable in this environment')
      resolve(null)
      return
    }

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)

      request.onupgradeneeded = (e) => {
        const db = e.target.result
        if (!db.objectStoreNames.contains('saved_items')) {
          db.createObjectStore('saved_items', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('cached_library')) {
          db.createObjectStore('cached_library', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('thumbnails')) {
          db.createObjectStore('thumbnails', { keyPath: 'id' })
        }
      }

      request.onsuccess = () => {
        dbInstance = request.result
        resolve(dbInstance)
      }

      request.onerror = (err) => {
        console.warn('[storageDb] open error:', err)
        resolve(null)
      }
    } catch (err) {
      console.warn('[storageDb] open exception:', err)
      resolve(null)
    }
  })

  return dbPromise
}

/**
 * One-time boot migration:
 * 1. Rescues legacy amethyst_saved_items and amethyst.cached_library into IDB
 * 2. Purges all amethyst.thumb_* and amethyst.thumb.* keys from localStorage (frees ~4.5MB)
 * 3. Removes legacy library keys from localStorage
 */
export async function migrateLegacyLocalStorageToIdb() {
  const db = await openStorageDb()

  // 1. Evict all legacy thumbnail keys to immediately unchoke localStorage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const toRemove = []
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i)
        if (key && (key.startsWith('amethyst.thumb_') || key.startsWith('amethyst.thumb.'))) {
          toRemove.push(key)
        }
      }
      toRemove.forEach((k) => {
        try {
          window.localStorage.removeItem(k)
        } catch {}
      })
      if (toRemove.length > 0) {
        console.log(`[storageDb] Evicted ${toRemove.length} legacy thumbnail keys from localStorage`)
      }
    }
  } catch {}

  const alreadyMigrated = safeStorage.getItem(MIGRATION_FLAG) === 'true'
  if (alreadyMigrated) return

  // 2. Rescue existing items from localStorage if any
  try {
    const rawSaved = safeStorage.getItem('amethyst_saved_items')
    if (rawSaved && db) {
      const parsed = JSON.parse(rawSaved)
      if (Array.isArray(parsed) && parsed.length > 0) {
        await persistSavedItemsToDb(parsed)
      }
    }
  } catch {}

  try {
    const rawCached = safeStorage.getItem('amethyst.cached_library')
    if (rawCached && db) {
      const parsed = JSON.parse(rawCached)
      if (Array.isArray(parsed) && parsed.length > 0) {
        await persistCachedLibraryToDb(parsed)
      }
    }
  } catch {}

  // 3. Mark migrated & clean up legacy keys
  safeStorage.setItem(MIGRATION_FLAG, 'true')
  try {
    safeStorage.removeItem('amethyst_saved_items')
    safeStorage.removeItem('amethyst.cached_library')
  } catch {}
}

/**
 * Load all saved items from IndexedDB.
 */
export async function loadSavedItemsFromDb() {
  const db = await openStorageDb()
  if (!db) return []

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('saved_items', 'readonly')
      const store = tx.objectStore('saved_items')
      const req = store.getAll()
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : [])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

/**
 * Persist all saved items to IndexedDB.
 */
export async function persistSavedItemsToDb(items) {
  const db = await openStorageDb()
  if (!db || !Array.isArray(items)) return false

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('saved_items', 'readwrite')
      const store = tx.objectStore('saved_items')
      const clearReq = store.clear()
      clearReq.onsuccess = () => {
        for (const item of items) {
          if (item && item.id) {
            store.put(item)
          }
        }
      }
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

/**
 * Load cached library items from IndexedDB.
 */
export async function loadCachedLibraryFromDb() {
  const db = await openStorageDb()
  if (!db) return []

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('cached_library', 'readonly')
      const store = tx.objectStore('cached_library')
      const req = store.getAll()
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : [])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

/**
 * Persist cached library items to IndexedDB.
 */
export async function persistCachedLibraryToDb(items) {
  const db = await openStorageDb()
  if (!db || !Array.isArray(items)) return false

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('cached_library', 'readwrite')
      const store = tx.objectStore('cached_library')
      const clearReq = store.clear()
      clearReq.onsuccess = () => {
        for (const item of items) {
          if (item && item.id) {
            store.put(item)
          }
        }
      }
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

/**
 * Get cached thumbnail from IndexedDB.
 */
export async function getThumbnailFromDb(id) {
  if (!id) return null
  const db = await openStorageDb()
  if (!db) return null

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('thumbnails', 'readonly')
      const store = tx.objectStore('thumbnails')
      const req = store.get(String(id))
      req.onsuccess = () => resolve(req.result?.data || null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

/**
 * Load all thumbnails from IndexedDB.
 */
export async function loadAllThumbnailsFromDb() {
  const db = await openStorageDb()
  if (!db) return []

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('thumbnails', 'readonly')
      const store = tx.objectStore('thumbnails')
      const req = store.getAll()
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : [])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

/**
 * Bulk save thumbnails to IndexedDB.
 */
export async function bulkPutThumbnailsToDb(entries) {
  const db = await openStorageDb()
  if (!db || !Array.isArray(entries)) return false

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('thumbnails', 'readwrite')
      const store = tx.objectStore('thumbnails')
      for (const entry of entries) {
        if (entry && entry.id && entry.data) {
          store.put({ id: String(entry.id), data: entry.data, updatedAt: Date.now() })
        }
      }
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

/**
 * Save thumbnail to IndexedDB (max 200KB per thumbnail).
 */
export async function saveThumbnailToDb(id, data) {
  if (!id || !data) return false
  const db = await openStorageDb()
  if (!db) return false

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('thumbnails', 'readwrite')
      const store = tx.objectStore('thumbnails')
      store.put({ id: String(id), data, updatedAt: Date.now() })
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

/**
 * Remove cached thumbnails whose item IDs no longer exist in the synced library.
 */
export async function pruneThumbnailsFromDb(validIds) {
  const db = await openStorageDb()
  if (!db) return false
  const validSet = new Set(Array.isArray(validIds) ? validIds.map((id) => String(id)) : [])

  return new Promise((resolve) => {
    try {
      const tx = db.transaction('thumbnails', 'readwrite')
      const store = tx.objectStore('thumbnails')
      const req = store.getAllKeys()
      req.onsuccess = () => {
        const keys = Array.isArray(req.result) ? req.result : []
        for (const key of keys) {
          if (!validSet.has(String(key))) {
            store.delete(key)
          }
        }
      }
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

