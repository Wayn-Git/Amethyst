import { safeStorage } from '../lib/storage.js'
import { loadSavedItems, persistSavedItems } from './capturePipeline.js'
import { removeShareJob } from './shareQueue.js'
import { getSecureKey } from './secureStorage.js'
import { getBundle } from './bundle.js'
import { deleteItemFromDrive, computeItemHash, getTargetDriveFolder } from './driveSync.js'
import { isTombstoned, recordTombstone, clearTombstone, TOMBSTONES_STORAGE_KEY } from './tombstones.js'

export { isTombstoned, recordTombstone, clearTombstone, TOMBSTONES_STORAGE_KEY }

export const PENDING_DELETES_STORAGE_KEY = 'amethyst.pending_deletes'

export function getPendingDeletes() {
  try {
    const raw = safeStorage.getItem(PENDING_DELETES_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {}
  return []
}

export function savePendingDeletes(list) {
  try {
    safeStorage.setItem(PENDING_DELETES_STORAGE_KEY, JSON.stringify(list || []))
  } catch {}
}

export function enqueuePendingDelete(job) {
  const list = getPendingDeletes()
  const exists = list.some((j) => (job.id && j.id === job.id) || (job.url && j.url === job.url))
  if (!exists) {
    list.push({ ...job, createdAt: Date.now(), attempts: 0 })
    savePendingDeletes(list)
  }
}

let isFlushingDeletes = false
export async function flushPendingDeletes(passedBundle = null) {
  if (isFlushingDeletes) return
  isFlushingDeletes = true
  try {
    const list = getPendingDeletes()
    if (list.length === 0) return

    const bundle = passedBundle || (await getBundle().catch(() => null))
    const composioKey =
      (await getSecureKey('COMPOSIO_API_KEY')) || bundle?.composio?.api_key
    const folderConfig = getTargetDriveFolder(bundle)

    const remaining = []
    for (const job of list) {
      let driveDone = !composioKey
      let pcDone = !job.backendId

      if (composioKey) {
        try {
          await deleteItemFromDrive({
            item: {
              id: job.id,
              url: job.url,
              drive_file_id: job.drive_file_id,
            },
            apiKey: composioKey,
            folderId: folderConfig.folderId,
            folderName: folderConfig.fallbackFolderName,
            bundle,
          })
          driveDone = true
        } catch (err) {
          console.warn('[flushPendingDeletes] Drive delete error:', err.message || err)
        }
      }

      if (job.backendId) {
        try {
          const { api } = await import('../api.js')
          await api.deleteLibraryItem(job.backendId, true)
          pcDone = true
        } catch (pcErr) {
          // If PC backend returns 404, consider done
          if (pcErr?.status === 404 || pcErr?.message?.includes('404')) {
            pcDone = true
          }
        }
      }

      if (!driveDone || !pcDone) {
        job.attempts = (job.attempts || 0) + 1
        if (job.attempts < 5) {
          remaining.push(job)
        }
      }
    }
    savePendingDeletes(remaining)
  } finally {
    isFlushingDeletes = false
  }
}

// Flush pending deletes when device comes back online
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    flushPendingDeletes().catch(() => {})
  })
}

/**
 * Single source of truth for deleting an item across:
 * 1. Tombstone registry (prevents resurrection during sync/load)
 * 2. Local saved items storage (amethyst_saved_items)
 * 3. Mobile share queue (amethyst.mobile.share_queue)
 * 4. Local cached library (amethyst.cached_library)
 * 5. Google Drive (GOOGLEDRIVE_GOOGLE_DRIVE_DELETE_FOLDER_OR_FILE_ACTION via Composio)
 * 6. Best-effort PC backend (api.deleteLibraryItem)
 */
export async function deleteLibraryItemEverywhere(item, { bundle: explicitBundle } = {}) {
  if (!item) return { success: false }

  const itemId = item.id != null ? String(item.id) : null
  const itemUrl = item.url || item.canonicalUrl || ''
  const itemHash = itemUrl ? computeItemHash(itemUrl) : null

  // 1. Record tombstone FIRST so background syncs won't re-add it
  recordTombstone(itemId, itemUrl)

  // 2. Remove from local SAVED_ITEMS_STORAGE_KEY
  try {
    const saved = loadSavedItems()
    const updated = saved.filter(
      (i) =>
        (itemId ? String(i.id) !== itemId : true) &&
        (itemHash ? String(i.id) !== itemHash : true) &&
        (!itemUrl || i.url !== itemUrl)
    )
    persistSavedItems(updated)
  } catch (err) {
    console.warn('[Delete] Error removing from saved items:', err)
  }

  // 3. Remove from shareQueue if present
  try {
    if (itemId) removeShareJob(itemId)
    if (itemHash && itemHash !== itemId) removeShareJob(itemHash)
  } catch (err) {
    console.warn('[Delete] Error removing from share queue:', err)
  }

  // 4. Remove from cached_library in safeStorage
  try {
    const raw = safeStorage.getItem('amethyst.cached_library')
    if (raw) {
      const cached = JSON.parse(raw)
      if (Array.isArray(cached)) {
        const updated = cached.filter(
          (i) =>
            (itemId ? String(i.id) !== itemId : true) &&
            (itemHash ? String(i.id) !== itemHash : true) &&
            (!itemUrl || i.url !== itemUrl)
        )
        safeStorage.setItem('amethyst.cached_library', JSON.stringify(updated))
      }
    }
  } catch (err) {
    console.warn('[Delete] Error updating cached library:', err)
  }

  // 5. Notify UI immediately so card is removed with zero lag
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('amethyst:library:item-deleted', {
        detail: { id: itemId, url: itemUrl },
      })
    )
  }

  const backendId =
    item.backend_id ||
    (typeof item.id === 'number' || (typeof item.id === 'string' && /^\d+$/.test(item.id))
      ? item.id
      : null)

  // 6. Enqueue durable pending delete for guaranteed background execution
  enqueuePendingDelete({
    id: itemId,
    url: itemUrl,
    itemHash,
    drive_file_id: item.drive_file_id || item.driveFileId || null,
    backendId,
  })

  // 7. Flush immediately in background
  const bundle = explicitBundle || (await getBundle().catch(() => null))
  flushPendingDeletes(bundle).catch(() => {})

  return { success: true }
}
