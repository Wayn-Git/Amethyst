import { initCapturePipeline } from './capturePipeline.js'
import { buildSharedPayload } from './shareTarget.js'
import { enqueueShare, processQueue } from './shareQueue.js'

let draining = false
let pendingRescan = false
let activeDrainPromise = null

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
export async function drainPendingShares({ bridge } = {}) {
  const activeBridge = resolveBridge(bridge)

  if (draining) {
    pendingRescan = true
    return activeDrainPromise
  }

  draining = true
  activeDrainPromise = (async () => {
    try {
      if (!activeBridge) return
      const onProgress = (ev) => forwardProgressEvent(activeBridge, ev)

      do {
        pendingRescan = false
        const raw = activeBridge.consumePendingShares?.()
        const items = parsePendingShares(raw)
        let enqueuedCount = 0

        for (const item of items) {
          const payload = buildWorkerShareInput(item)
          if (!payload) continue
          const title = extractShareTitle(item)
          await enqueueShare(payload, { autoProcess: false, title })
          enqueuedCount += 1
        }

        if (enqueuedCount > 0) {
          await processQueue({ onProgress })
        }
      } while (pendingRescan)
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
export async function startShareWorker({ bridge } = {}) {
  const activeBridge = resolveBridge(bridge)
  if (typeof window !== 'undefined') {
    window.__AMETHYST_SHARE_WORKER = true
    window.__drainPendingShares = () => drainPendingShares({ bridge: activeBridge })
  }

  try {
    await initCapturePipeline()
  } catch (err) {
    console.warn('[ShareWorker] initCapturePipeline failed:', err?.message || err)
  }

  return drainPendingShares({ bridge: activeBridge })
}

if (typeof window !== 'undefined' && window.AmethystWorkerBridge) {
  startShareWorker({ bridge: window.AmethystWorkerBridge }).catch((err) => {
    console.warn('[ShareWorker] Auto-start failed:', err?.message || err)
  })
}
