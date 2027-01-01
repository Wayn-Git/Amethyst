import { initCapturePipeline, flushSavedItemsPersistence } from './capturePipeline.js'
import { buildSharedPayload } from './shareTarget.js'
import { enqueueShare, processQueue, getShareJobs } from './shareQueue.js'

let draining = false
let pendingRescan = false
let activeDrainPromise = null
let initPromise = null

function parsePendingShares(raw) {
  if (Array.isArray(raw)) return raw
  if (!raw || typeof raw !== 'string') return []
  const trimmed = raw.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : []
  } catch (err) {
    console.warn('[ShareWorker] Failed parsing pending shares JSON:', err?.message || err)
    return []
  }
}

function buildWorkerShareInput(item) {
  const rawPayload = buildSharedPayload(item)
  const itemUrl = typeof item?.url === 'string' ? item.url.trim() : ''
  if (rawPayload) {
    if (itemUrl && !rawPayload.includes(itemUrl)) {
      return `${rawPayload}\n${itemUrl}`
    }
    return rawPayload.trim()
  }
  return itemUrl
}

function extractShareTitle(item) {
  if (!item || typeof item !== 'object') return ''
  if (typeof item.subject === 'string' && item.subject.trim()) {
    return item.subject.trim()
  }
  return typeof item.title === 'string' ? item.title.trim() : ''
}

function forwardProgressEvent(bridge, ev) {
  if (!bridge || !ev) return
  const jobId = ev.id || ev.jobId || ''
  if (ev.state === 'completed') {
    bridge.completeJob?.(jobId, ev.itemId || '', ev.title || '')
    return
  }
  if (ev.state === 'failed') {
    bridge.failJob?.(jobId, ev.error || ev.progress || 'Share processing failed')
    return
  }
  const pct = typeof ev.percent === 'number' && !Number.isNaN(ev.percent) ? ev.percent : 0
  bridge.updateProgress?.(jobId, pct, ev.progress || '', ev.title || '')
}

function resolveBridge(bridge) {
  return bridge || (typeof window !== 'undefined' ? window.AmethystWorkerBridge : null)
}

/**
 * Drain all pending shares from the native worker bridge sequentially.
 * Re-entrant calls mark pendingRescan so shares queued mid-run are never missed.
 */
export async function drainPendingShares({ bridge, initPipeline = initCapturePipeline } = {}) {
  const activeBridge = resolveBridge(bridge)

  if (draining) {
    pendingRescan = true
    return activeDrainPromise
  }

  draining = true
  activeDrainPromise = (async () => {
    try {
      if (initPromise) {
        await initPromise
      } else {
        const fallbackInit = Promise.resolve()
          .then(() => initPipeline())
          .catch((err) => {
            console.warn('[ShareWorker] initCapturePipeline failed:', err?.message || err)
          })
        initPromise = fallbackInit
        await fallbackInit
      }

      if (!activeBridge) return
      const onProgress = (ev) => forwardProgressEvent(activeBridge, ev)

      do {
        pendingRescan = false
        const raw = activeBridge.consumePendingShares?.()
        const items = parsePendingShares(raw)
        let enqueuedCount = 0

        for (let i = items.length - 1; i >= 0; i--) {
          const item = items[i]
          const payload = buildWorkerShareInput(item)
          if (!payload) continue
          const title = extractShareTitle(item)
          await enqueueShare(payload, { autoProcess: false, title })
          enqueuedCount += 1
        }

        const hasPendingPersisted = getShareJobs().some(
          (j) =>
            j &&
            (j.state === 'queued' ||
              j.state === 'processing' ||
              (j.state === 'failed' && !j.authError && j.nextRetryAt > 0 && j.nextRetryAt <= Date.now()))
        )
        if (enqueuedCount > 0 || hasPendingPersisted) {
          await processQueue({ onProgress })
        }
        await flushSavedItemsPersistence().catch(() => {})
      } while (pendingRescan)
    } catch (err) {
      await flushSavedItemsPersistence().catch(() => {})
      throw err
    } finally {
      draining = false
      pendingRescan = false
      activeDrainPromise = null
      try {
        activeBridge?.onQueueDrained?.()
      } catch (err) {
        console.warn('[ShareWorker] onQueueDrained callback failed:', err?.message || err)
      }
    }
  })()

  return activeDrainPromise
}

/**
 * Boot the headless share worker, initialize local capture storage, and drain pending shares.
 */
export async function startShareWorker({ bridge, initPipeline = initCapturePipeline } = {}) {
  const activeBridge = resolveBridge(bridge)
  const currentInit = Promise.resolve()
    .then(() => initPipeline())
    .catch((err) => {
      console.warn('[ShareWorker] initCapturePipeline failed:', err?.message || err)
    })
  initPromise = currentInit

  if (typeof window !== 'undefined') {
    window.__AMETHYST_SHARE_WORKER = true
    window.__drainPendingShares = () => drainPendingShares({ bridge: activeBridge, initPipeline })
  }

  await currentInit
  return drainPendingShares({ bridge: activeBridge, initPipeline })
}

if (typeof window !== 'undefined' && window.AmethystWorkerBridge) {
  startShareWorker({ bridge: window.AmethystWorkerBridge }).catch((err) => {
    console.warn('[ShareWorker] Auto-start failed:', err?.message || err)
  })
}
