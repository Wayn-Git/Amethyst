import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { safeStorage } from '../../lib/storage.js'

export const TRANSFER_STORAGE_KEY = 'amethyst.phase3.transfers.v1'

export const TRANSFER_STATUSES = new Set([
  'queued',
  'working',
  'paused',
  'complete',
  'failed',
  'offline',
])

export function computeChecksum(seedText) {
  const bytes = new TextEncoder().encode(String(seedText || 'amethyst'))
  return bytesToHex(sha256(bytes)).slice(0, 16)
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function normalizeTransferJob(raw, index = 0) {
  const size = Math.max(1024, Number(raw?.size) || 2400000)
  const transferredBytes = Math.min(size, Math.max(0, Number(raw?.transferredBytes) || 0))
  const progress =
    typeof raw?.progress === 'number'
      ? Math.max(0, Math.min(100, Math.round(raw.progress)))
      : Math.round((transferredBytes / size) * 100)
  const status = TRANSFER_STATUSES.has(raw?.status) ? raw.status : 'queued'
  const fileName = String(raw?.fileName || raw?.name || `file-${index + 1}`)
  const id = String(raw?.id || `tx-${index + 1}-${computeChecksum(fileName).slice(0, 8)}`)
  const extMatch = fileName.match(/\.([^.]+)$/)
  const ext = String(raw?.ext || (extMatch ? extMatch[1] : '')).toLowerCase()
  const allowedKinds = new Set(['file', 'image', 'video', 'audio', 'code', 'doc', 'archive', 'app', 'clipboard'])
  return {
    id,
    direction: raw?.direction === 'pc-to-phone' || raw?.direction === 'nearby' ? raw.direction : 'phone-to-pc',
    source: String(raw?.source || 'This phone'),
    target: String(raw?.target || 'cavelinux'),
    fileName,
    remoteName: raw?.remoteName ? String(raw.remoteName) : '',
    path: raw?.path ? String(raw.path) : '',
    ext,
    mime: String(raw?.mime || 'application/octet-stream'),
    kind: allowedKinds.has(raw?.kind) ? raw.kind : 'file',
    localUrl: raw?.localUrl ? String(raw.localUrl) : '',
    thumbUrl: raw?.thumbUrl ? String(raw.thumbUrl) : '',
    size,
    transferredBytes,
    progress,
    rate: status === 'working' ? String(raw?.rate || '12 MB/s') : '',
    status,
    error: status === 'failed' ? String(raw?.error || 'Connection lost') : null,
    retryCount: Math.max(0, Number(raw?.retryCount) || 0),
    resumeToken: String(raw?.resumeToken || `rt-${computeChecksum(`${id}:${fileName}`)}`),
    checksum: String(raw?.checksum || computeChecksum(`${fileName}:${size}`)),
    verified: Boolean(raw?.verified && status === 'complete'),
    stripLocation: Boolean(raw?.stripLocation),
    createdAt: Number(raw?.createdAt) || 1765460000000 - index * 60000,
    updatedAt: Number(raw?.updatedAt) || 1765460000000 - index * 60000,
  }
}

export function getInitialTransferQueue(pcName = 'cavelinux') {
  const base = 1765460000000
  return [
    normalizeTransferJob({
      id: 'tx-design-zip',
      direction: 'phone-to-pc',
      source: 'This phone',
      target: pcName,
      fileName: 'design.zip',
      mime: 'application/zip',
      kind: 'file',
      size: 24 * 1024 * 1024,
      transferredBytes: Math.round(24 * 1024 * 1024 * 0.68),
      progress: 68,
      rate: '12 MB/s',
      status: 'working',
      resumeToken: 'rt-design-zip-68',
      createdAt: base,
      updatedAt: base,
    }),
    normalizeTransferJob({
      id: 'tx-video-mp4',
      direction: 'phone-to-pc',
      source: 'This phone',
      target: pcName,
      fileName: 'video.mp4',
      mime: 'video/mp4',
      kind: 'file',
      size: 48 * 1024 * 1024,
      transferredBytes: Math.round(48 * 1024 * 1024 * 0.32),
      progress: 32,
      status: 'failed',
      error: 'Connection lost',
      retryCount: 1,
      resumeToken: 'rt-video-mp4-32',
      createdAt: base - 120000,
      updatedAt: base - 90000,
    }),
    normalizeTransferJob({
      id: 'tx-holiday-jpg',
      direction: 'phone-to-pc',
      source: 'Photos',
      target: pcName,
      fileName: 'holiday.jpg',
      mime: 'image/jpeg',
      kind: 'image',
      size: 3200 * 1024,
      transferredBytes: 3200 * 1024,
      progress: 100,
      status: 'complete',
      verified: true,
      stripLocation: true,
      createdAt: base - 300000,
      updatedAt: base - 280000,
    }),
    normalizeTransferJob({
      id: 'tx-brief-pdf',
      direction: 'pc-to-phone',
      source: pcName,
      target: 'This phone',
      fileName: 'brief.pdf',
      mime: 'application/pdf',
      kind: 'file',
      size: 2400 * 1024,
      transferredBytes: 2400 * 1024,
      progress: 100,
      status: 'complete',
      verified: true,
      createdAt: base - 600000,
      updatedAt: base - 580000,
    }),
  ]
}

export function loadTransferQueue(pcName = 'cavelinux') {
  try {
    const raw = safeStorage.getItem(TRANSFER_STORAGE_KEY)
    if (!raw) return getInitialTransferQueue(pcName)
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return getInitialTransferQueue(pcName)
    return parsed.map((item, idx) => normalizeTransferJob(item, idx))
  } catch {
    return getInitialTransferQueue(pcName)
  }
}

export function saveTransferQueue(queue) {
  try {
    safeStorage.setItem(TRANSFER_STORAGE_KEY, JSON.stringify(queue))
  } catch {
    // Ignore quota errors
  }
}

export const TRANSFER_LIVE_STORAGE_KEY = 'amethyst.mobile.transfers.live.v2'

export function loadLiveTransferQueue() {
  try {
    const raw = safeStorage.getItem(TRANSFER_LIVE_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map((item, idx) => normalizeTransferJob(item, idx)) : []
  } catch {
    return []
  }
}

export function saveLiveTransferQueue(queue) {
  try {
    safeStorage.setItem(TRANSFER_LIVE_STORAGE_KEY, JSON.stringify(queue))
  } catch {
    // Ignore quota errors
  }
}

function makeUniqueName(fileName, existingNames) {
  if (!existingNames.has(fileName)) return fileName
  const dot = fileName.lastIndexOf('.')
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName
  const ext = dot > 0 ? fileName.slice(dot) : ''
  let n = 2
  while (existingNames.has(`${stem} (${n})${ext}`)) n += 1
  return `${stem} (${n})${ext}`
}

export function findDuplicateJobs(queue, incoming) {
  const activeNames = new Set(queue.map((j) => j.fileName.toLowerCase()))
  return incoming.filter((item) => activeNames.has(String(item.fileName || item.name || '').toLowerCase()))
}

export function enqueue(queue, incoming, options = {}) {
  const {
    pcConnected = true,
    duplicatePolicy = 'keep-both', // 'keep-both' | 'replace' | 'skip'
    now = Date.now(),
  } = options

  const items = Array.isArray(incoming) ? incoming : [incoming]
  let next = [...queue]
  const added = []

  const hasWorking = next.some((j) => j.status === 'working')
  let assignedWorking = hasWorking

  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i]
    const rawName = String(raw.fileName || raw.name || `item-${i + 1}`)
    const existingIdx = next.findIndex((j) => j.fileName.toLowerCase() === rawName.toLowerCase())

    let finalName = rawName
    if (existingIdx !== -1) {
      if (duplicatePolicy === 'skip') continue
      if (duplicatePolicy === 'replace') {
        next.splice(existingIdx, 1)
      } else {
        finalName = makeUniqueName(rawName, new Set(next.map((j) => j.fileName)))
      }
    }

    const canSendNow = raw.direction === 'nearby' ? options.nearbyOnline !== false : pcConnected
    let status = canSendNow ? (assignedWorking ? 'queued' : 'working') : 'offline'
    if (status === 'working') assignedWorking = true

    const job = normalizeTransferJob(
      {
        ...raw,
        id: raw.id || `tx-${now}-${i}`,
        fileName: finalName,
        transferredBytes: Number(raw.transferredBytes) || 0,
        progress: Number(raw.progress) || 0,
        status,
        rate: status === 'working' ? raw.rate || '12 MB/s' : '',
        error: null,
        verified: false,
        createdAt: now + i,
        updatedAt: now + i,
      },
      i
    )
    next = [job, ...next]
    added.push(job)
  }

  return { queue: next, added }
}

export function pause(queue, id, now = Date.now()) {
  return queue.map((job) => {
    if (job.id !== id) return job
    if (job.status !== 'working' && job.status !== 'queued') return job
    return {
      ...job,
      status: 'paused',
      rate: '',
      updatedAt: now,
    }
  })
}

export function resume(queue, id, options = {}) {
  const { pcConnected = true, now = Date.now() } = options
  const hasWorking = queue.some((j) => j.id !== id && j.status === 'working')
  return queue.map((job) => {
    if (job.id !== id) return job
    if (job.status !== 'paused' && job.status !== 'offline') return job
    const online = job.direction === 'nearby' ? options.nearbyOnline !== false : pcConnected
    const nextStatus = online ? (hasWorking ? 'queued' : 'working') : 'offline'
    return {
      ...job,
      status: nextStatus,
      rate: nextStatus === 'working' ? '12 MB/s' : '',
      error: null,
      updatedAt: now,
    }
  })
}

export function retry(queue, id, options = {}) {
  const { pcConnected = true, now = Date.now() } = options
  const hasWorking = queue.some((j) => j.id !== id && j.status === 'working')
  return queue.map((job) => {
    if (job.id !== id) return job
    if (job.status !== 'failed') return job
    const online = job.direction === 'nearby' ? options.nearbyOnline !== false : pcConnected
    const nextStatus = online ? (hasWorking ? 'queued' : 'working') : 'offline'
    return {
      ...job,
      status: nextStatus,
      rate: nextStatus === 'working' ? '10 MB/s' : '',
      error: null,
      retryCount: job.retryCount + 1,
      updatedAt: now,
    }
  })
}

export function cancel(queue, id) {
  return queue.filter((job) => job.id !== id)
}

export function clear(queue, filter = 'complete') {
  if (filter === 'all') return []
  return queue.filter((job) => job.status !== filter)
}

export function drainOfflineQueue(queue, options = {}) {
  const { pcConnected = true, now = Date.now() } = options
  if (!pcConnected) return queue
  let hasWorking = queue.some((j) => j.status === 'working')
  return queue.map((job) => {
    if (job.status !== 'offline') return job
    const nextStatus = hasWorking ? 'queued' : 'working'
    if (nextStatus === 'working') hasWorking = true
    return {
      ...job,
      status: nextStatus,
      rate: nextStatus === 'working' ? '12 MB/s' : '',
      updatedAt: now,
    }
  })
}

export function tickTransfer(queue, id, deltaBytes, now = Date.now()) {
  let completedJob = null
  let next = queue.map((job) => {
    if (job.id !== id || job.status !== 'working') return job
    const transferredBytes = Math.min(job.size, job.transferredBytes + Math.max(0, deltaBytes))
    const progress = Math.min(100, Math.round((transferredBytes / job.size) * 100))
    if (transferredBytes >= job.size) {
      const verified = Boolean(job.checksum && job.checksum.length >= 8)
      completedJob = {
        ...job,
        transferredBytes: job.size,
        progress: 100,
        rate: '',
        status: 'complete',
        verified,
        updatedAt: now,
      }
      return completedJob
    }
    return {
      ...job,
      transferredBytes,
      progress,
      updatedAt: now,
    }
  })

  // Promote next queued item if the working item finished
  if (completedJob && !next.some((j) => j.status === 'working')) {
    const queuedIdx = next.findIndex((j) => j.status === 'queued')
    if (queuedIdx !== -1) {
      next = next.map((j, idx) =>
        idx === queuedIdx ? { ...j, status: 'working', rate: '12 MB/s', updatedAt: now } : j
      )
    }
  }

  return { queue: next, completedJob }
}

export function getTransferSummary(queue) {
  const list = Array.isArray(queue) ? queue : []
  const working = list.filter((j) => j.status === 'working')
  const queued = list.filter((j) => j.status === 'queued')
  const paused = list.filter((j) => j.status === 'paused')
  const offline = list.filter((j) => j.status === 'offline')
  const failed = list.filter((j) => j.status === 'failed')
  const complete = list.filter((j) => j.status === 'complete')
  const activeCount = working.length + queued.length
  const firstActive = working[0] || queued[0] || null
  return {
    activeCount,
    workingCount: working.length,
    queuedCount: queued.length,
    pausedCount: paused.length,
    offlineCount: offline.length,
    failedCount: failed.length,
    completeCount: complete.length,
    firstActive,
  }
}

