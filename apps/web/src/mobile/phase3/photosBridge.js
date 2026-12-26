import { execute, isNativePhone } from '../../lib/phone/native.js'

export const PHOTO_GRID_DENSITIES = [2, 3, 4, 5]
export const DEFAULT_PHOTO_GRID_COLS = 4
export const PHOTOS_PAGE_SIZE = 120
export const PHOTO_THUMB_MAX_CONCURRENT = 4
export const PHOTO_THUMB_CACHE_MAX = 240

const PHOTO_GRADIENTS = ['#1E3A5F', '#0D2F6E', '#236AD8', '#3B82F6']

const KNOWN_BUCKET_ALIASES = new Map([
  ['download', 'Downloads'],
  ['downloads', 'Downloads'],
  ['camera', 'Camera'],
  ['dcim', 'Camera'],
  ['screenshots', 'Screenshots'],
  ['screenshot', 'Screenshots'],
])

export function clampGridDensity(cols) {
  const num = Number(cols)
  if (!Number.isFinite(num)) return DEFAULT_PHOTO_GRID_COLS
  const rounded = Math.round(num)
  if (rounded <= 2) return 2
  if (rounded >= 5) return 5
  return rounded
}

export function cycleGridDensity(currentCols) {
  const cols = clampGridDensity(currentCols)
  const idx = PHOTO_GRID_DENSITIES.indexOf(cols)
  if (idx < 0) return DEFAULT_PHOTO_GRID_COLS
  return PHOTO_GRID_DENSITIES[(idx + 1) % PHOTO_GRID_DENSITIES.length]
}

export function computeNextGridDensity(currentCols, scaleDelta, { minCols = 2, maxCols = 5 } = {}) {
  const cols = clampGridDensity(currentCols)
  const scale = Number(scaleDelta)
  if (!Number.isFinite(scale) || scale <= 0) return cols
  // Pinching fingers apart (scale > 1) zooms in -> larger tiles -> fewer columns.
  if (scale >= 1.18) return Math.max(minCols, cols - 1)
  // Pinching fingers together (scale < 1) zooms out -> smaller tiles -> more columns.
  if (scale <= 0.84) return Math.min(maxCols, cols + 1)
  return cols
}

export function normalizeFolderName(rawBucket = '', relativePath = '', kind = '') {
  const bucket = String(rawBucket || '').trim()
  const rel = String(relativePath || '').trim().replace(/\\/g, '/')
  const bucketLow = bucket.toLowerCase()
  const relLow = rel.toLowerCase()

  if (
    bucketLow === 'download' ||
    bucketLow === 'downloads' ||
    relLow === 'download' ||
    relLow.startsWith('download/') ||
    relLow.startsWith('downloads/')
  ) {
    return 'Downloads'
  }
  if (bucketLow === 'camera' || relLow.startsWith('dcim/camera')) {
    return 'Camera'
  }
  if (bucketLow.includes('screenshot') || relLow.includes('screenshot')) {
    return 'Screenshots'
  }
  if (KNOWN_BUCKET_ALIASES.has(bucketLow)) {
    return KNOWN_BUCKET_ALIASES.get(bucketLow)
  }
  if (bucket) return bucket
  if (rel) {
    const parts = rel.split('/').filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return kind === 'video' ? 'Videos' : 'Other'
}

export function toFolderChipId(folderName = '') {
  const clean = String(folderName || '').trim().toLowerCase()
  if (!clean || clean === 'all' || clean === 'all photos') return 'all'
  if (clean === 'download' || clean === 'downloads') return 'downloads'
  if (clean === 'camera') return 'camera'
  if (clean === 'screenshot' || clean === 'screenshots') return 'screenshots'
  if (clean === 'video' || clean === 'videos') return 'videos'
  return `folder:${clean}`
}

export function resolveTimestampMs(raw = {}) {
  const candidates = [raw.dateTaken, raw.tsMs, raw.modified, raw.modifiedAt]
  for (const val of candidates) {
    const num = Number(val)
    if (Number.isFinite(num) && num > 0) {
      // Defensive handling if a timestamp was provided in Unix seconds.
      return num < 10_000_000_000 ? num * 1000 : num
    }
  }
  return 0
}

export function resolveDateBucket(tsMs, nowMs = Date.now(), fallbackLabel = '') {
  if (!Number.isFinite(tsMs) || tsMs <= 0) {
    const clean = String(fallbackLabel || '').trim()
    if (clean) {
      return { key: `label:${clean.toLowerCase()}`, label: clean, dateLabel: clean }
    }
    return { key: 'unknown', label: 'Earlier', dateLabel: 'Earlier' }
  }

  const now = new Date(nowMs)
  const itemDate = new Date(tsMs)
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfItemDay = new Date(itemDate.getFullYear(), itemDate.getMonth(), itemDate.getDate()).getTime()
  const dayDiff = Math.round((startOfToday - startOfItemDay) / 86_400_000)

  const shortDate = itemDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: itemDate.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  })

  if (dayDiff <= 0) {
    return { key: 'today', label: 'Today', dateLabel: `Today · ${shortDate}` }
  }
  if (dayDiff === 1) {
    return { key: 'yesterday', label: 'Yesterday', dateLabel: `Yesterday · ${shortDate}` }
  }
  if (dayDiff <= 6) {
    return { key: 'this-week', label: 'This week', dateLabel: shortDate }
  }

  const monthLabel = itemDate.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  })
  const monthKey = `month:${itemDate.getFullYear()}-${String(itemDate.getMonth() + 1).padStart(2, '0')}`
  return { key: monthKey, label: monthLabel, dateLabel: shortDate }
}

export function formatDurationMs(durationMs) {
  const sec = Math.max(0, Math.round(Number(durationMs || 0) / 1000))
  if (sec <= 0) return '0:00'
  const mins = Math.floor(sec / 60)
  const rem = sec % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

export function formatPhotoBytes(bytes) {
  const num = Number(bytes || 0)
  if (!Number.isFinite(num) || num <= 0) return ''
  if (num < 1024) return `${num} B`
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(0)} KB`
  return `${(num / (1024 * 1024)).toFixed(1)} MB`
}

export function normalizePhotoItem(raw = {}, idx = 0, nowMs = Date.now()) {
  const nativeId = raw.nativeId
    ? String(raw.nativeId)
    : raw.id && !String(raw.id).startsWith('photo-') && !String(raw.id).startsWith('native-photo-')
      ? String(raw.id)
      : ''
  const id = raw.id
    ? String(raw.id).startsWith('native-photo-') || String(raw.id).startsWith('photo-')
      ? String(raw.id)
      : nativeId
        ? `native-photo-${nativeId}`
        : String(raw.id)
    : `native-photo-${idx}`

  const kind = raw.kind === 'video' || raw.type === 'video' ? 'video' : 'image'
  const type = kind === 'video' ? 'video' : 'photo'
  const folder = raw.folder
    ? normalizeFolderName(raw.folder, raw.relativePath, kind)
    : normalizeFolderName(raw.bucket || (raw.category === 'screenshots' ? 'Screenshots' : raw.category === 'camera' ? 'Camera' : ''), raw.relativePath, kind)
  const bucket = String(raw.bucket || folder || '')
  const tsMs = resolveTimestampMs(raw)
  const fallbackDateLabel = raw.dateGroup || raw.dateLabel || ''
  const dateBucket = resolveDateBucket(tsMs, nowMs, fallbackDateLabel)

  const folderLow = folder.toLowerCase()
  const category = raw.category
    || (type === 'video'
      ? 'videos'
      : folderLow === 'screenshots'
        ? 'screenshots'
        : folderLow === 'downloads'
          ? 'downloads'
          : 'camera')

  const hue = raw.hue || PHOTO_GRADIENTS[idx % PHOTO_GRADIENTS.length]
  const bg = raw.bg || `linear-gradient(135deg, ${hue}, #0A5FE0)`
  const durationMs = Number(raw.durationMs || 0)
  const durationLabel = raw.durationLabel || (type === 'video' ? formatDurationMs(durationMs) : '')

  return {
    id,
    nativeId,
    contentUri: raw.contentUri || '',
    fileName: raw.fileName || raw.name || `Photo_${idx + 1}.${type === 'video' ? 'mp4' : 'jpg'}`,
    mime: raw.mime || (type === 'video' ? 'video/mp4' : 'image/jpeg'),
    type,
    kind,
    category,
    bucket,
    folder,
    folderId: toFolderChipId(folder),
    relativePath: raw.relativePath || '',
    width: Number(raw.width || 0),
    height: Number(raw.height || 0),
    bytes: Number(raw.bytes ?? raw.size ?? 0),
    tsMs,
    modifiedAt: tsMs,
    dateGroupKey: dateBucket.key,
    dateGroup: dateBucket.label,
    dateLabel: raw.dateLabel && !tsMs ? raw.dateLabel : dateBucket.dateLabel,
    durationMs,
    durationLabel,
    thumbUrl: raw.thumbUrl || '',
    bg,
    hue,
    hasLocationMetadata: raw.hasLocationMetadata !== false,
  }
}

export function folderMatches(item, folderId = 'all') {
  const target = String(folderId || 'all')
  if (!target || target === 'all') return true
  if (target === 'videos') return item.type === 'video' || item.kind === 'video' || item.category === 'videos' || item.folderId === 'videos'
  if (target === 'downloads') return item.folderId === 'downloads' || normalizeFolderName(item.bucket || item.folder, item.relativePath) === 'Downloads'
  if (target === 'camera') return item.folderId === 'camera' || item.category === 'camera'
  if (target === 'screenshots') return item.folderId === 'screenshots' || item.category === 'screenshots'
  return item.folderId === target || toFolderChipId(item.folder) === target
}

export function sortAndGroupPhotosByDate(items = [], nowMs = Date.now()) {
  const list = Array.isArray(items) ? items.slice() : []
  list.sort((a, b) => {
    const ta = Number(a.tsMs || a.modifiedAt || 0)
    const tb = Number(b.tsMs || b.modifiedAt || 0)
    if (tb !== ta) return tb - ta
    return String(a.id).localeCompare(String(b.id))
  })

  const groupMap = new Map()
  for (const item of list) {
    const bucket = item.dateGroupKey && item.dateGroup
      ? { key: item.dateGroupKey, label: item.dateGroup }
      : resolveDateBucket(Number(item.tsMs || item.modifiedAt || 0), nowMs, item.dateGroup || item.dateLabel)
    let entry = groupMap.get(bucket.key)
    if (!entry) {
      entry = { key: bucket.key, label: bucket.label, items: [] }
      groupMap.set(bucket.key, entry)
    }
    entry.items.push(item)
  }

  return {
    sortedItems: list,
    groups: Array.from(groupMap.values()),
  }
}

export function buildFolderChips(albums = [], items = [], totalCount = null) {
  const countsById = new Map()
  const namesById = new Map()
  const apiAlbumById = new Map()

  const ensureEntry = (id, label, apiAlbum = '') => {
    if (!namesById.has(id)) namesById.set(id, label)
    if (apiAlbum && !apiAlbumById.has(id)) apiAlbumById.set(id, apiAlbum)
  }

  if (Array.isArray(albums) && albums.length > 0) {
    for (const alb of albums) {
      const rawName = String(alb?.name || alb?.bucket || '').trim()
      if (!rawName) continue
      const normalized = normalizeFolderName(rawName, alb?.relativePath)
      const id = toFolderChipId(normalized)
      ensureEntry(id, normalized, rawName)
      countsById.set(id, (countsById.get(id) || 0) + Number(alb?.count || 0))
    }
  } else {
    for (const item of items) {
      const normalized = normalizeFolderName(item.bucket || item.folder, item.relativePath, item.kind)
      const id = toFolderChipId(normalized)
      ensureEntry(id, normalized, item.bucket || normalized)
      countsById.set(id, (countsById.get(id) || 0) + 1)
    }
  }

  const videoItemCount = items.filter((item) => item.type === 'video' || item.kind === 'video').length
  if (videoItemCount > 0 && !countsById.has('videos')) {
    countsById.set('videos', videoItemCount)
  }

  const resolvedTotal = typeof totalCount === 'number' && totalCount >= 0 ? totalCount : items.length
  const chips = [
    { id: 'all', label: 'All Photos', apiAlbum: '', count: resolvedTotal },
    {
      id: 'downloads',
      label: 'Downloads',
      apiAlbum: apiAlbumById.get('downloads') || 'Downloads',
      count: countsById.get('downloads') ?? null,
    },
    {
      id: 'camera',
      label: 'Camera',
      apiAlbum: apiAlbumById.get('camera') || 'Camera',
      count: countsById.get('camera') ?? null,
    },
    {
      id: 'screenshots',
      label: 'Screenshots',
      apiAlbum: apiAlbumById.get('screenshots') || 'Screenshots',
      count: countsById.get('screenshots') ?? null,
    },
    {
      id: 'videos',
      label: 'Videos',
      apiAlbum: '',
      count: countsById.get('videos') ?? null,
    },
  ]

  const primaryIds = new Set(chips.map((c) => c.id))
  const extra = []
  for (const [id, count] of countsById.entries()) {
    if (primaryIds.has(id)) continue
    extra.push({
      id,
      label: namesById.get(id) || id.replace(/^folder:/, ''),
      apiAlbum: apiAlbumById.get(id) || namesById.get(id) || '',
      count,
    })
  }
  extra.sort((a, b) => (b.count || 0) - (a.count || 0) || a.label.localeCompare(b.label))

  return [...chips, ...extra]
}

export function mergePhotoPages(existing = [], incoming = []) {
  const byId = new Map()
  for (const item of existing) {
    byId.set(item.id, item)
  }
  for (const item of incoming) {
    const prev = byId.get(item.id)
    byId.set(item.id, prev && prev.thumbUrl && !item.thumbUrl ? { ...item, thumbUrl: prev.thumbUrl } : item)
  }
  return Array.from(byId.values())
}

export async function loadPhotosPage({
  offset = 0,
  limit = PHOTOS_PAGE_SIZE,
  album = '',
  executeFn = execute,
  isNative = isNativePhone(),
  nowMs = Date.now(),
} = {}) {
  if (!isNative) {
    return {
      native: false,
      items: [],
      albums: [],
      total: 0,
      filteredTotal: 0,
      offset: 0,
      hasMore: false,
      limited: false,
      mediaFull: true,
      requiresPermission: null,
    }
  }

  const res = await executeFn('photos.list', {
    limit,
    offset,
    album: album || '',
  })
  if (!res) {
    return {
      native: true,
      items: [],
      albums: [],
      total: 0,
      filteredTotal: 0,
      offset,
      hasMore: false,
      limited: false,
      mediaFull: false,
      requiresPermission: null,
    }
  }

  const rawItems = Array.isArray(res.items) ? res.items : []
  const items = rawItems.map((item, i) => normalizePhotoItem(item, offset + i, nowMs))
  const total = typeof res.total === 'number' ? res.total : items.length
  const filteredTotal = typeof res.filteredTotal === 'number' ? res.filteredTotal : total
  const resOffset = typeof res.offset === 'number' ? res.offset : offset
  const hasMore = typeof res.hasMore === 'boolean' ? res.hasMore : resOffset + items.length < filteredTotal

  return {
    native: true,
    items,
    albums: Array.isArray(res.albums) ? res.albums : [],
    total,
    filteredTotal,
    offset: resOffset,
    hasMore,
    limited: Boolean(res.limited),
    mediaFull: res.mediaFull !== false && !res.requiresPermission,
    requiresPermission: res.requiresPermission || null,
  }
}

export function createThumbnailLoader({
  executeFn = execute,
  maxConcurrent = PHOTO_THUMB_MAX_CONCURRENT,
  maxCacheEntries = PHOTO_THUMB_CACHE_MAX,
} = {}) {
  const cache = new Map()
  const inflight = new Map()
  const queue = []
  let active = 0
  let peakActive = 0
  let disposed = false

  const touchLru = (key, value) => {
    if (cache.has(key)) cache.delete(key)
    cache.set(key, value)
    while (cache.size > maxCacheEntries) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  }

  const getCached = (nativeId, maxPx = 240) => {
    if (!nativeId) return ''
    const key = `${nativeId}:${maxPx}`
    if (!cache.has(key)) return ''
    const val = cache.get(key)
    touchLru(key, val)
    return val
  }

  const pump = () => {
    if (disposed) return
    while (active < maxConcurrent && queue.length > 0) {
      const task = queue.shift()
      if (!task) continue
      if (task.cancelled) {
        task.resolve('')
        continue
      }
      active += 1
      if (active > peakActive) peakActive = active
      Promise.resolve()
        .then(() =>
          executeFn('photos.thumbnail', {
            id: String(task.nativeId),
            maxPx: task.maxPx,
            size: task.maxPx,
          })
        )
        .then((res) => {
          const url = res?.ok && res?.dataUrl ? String(res.dataUrl) : ''
          if (url) touchLru(task.key, url)
          task.resolve(url)
        })
        .catch(() => {
          task.resolve('')
        })
        .finally(() => {
          active = Math.max(0, active - 1)
          inflight.delete(task.key)
          pump()
        })
    }
  }

  const requestThumbnail = (nativeId, maxPx = 240) => {
    if (disposed || !nativeId) return Promise.resolve('')
    const cached = getCached(nativeId, maxPx)
    if (cached) return Promise.resolve(cached)
    const key = `${nativeId}:${maxPx}`
    if (inflight.has(key)) return inflight.get(key)

    let taskRef = null
    const promise = new Promise((resolve) => {
      taskRef = { key, nativeId, maxPx, resolve, cancelled: false }
      queue.push(taskRef)
      pump()
    })
    promise.cancel = () => {
      if (taskRef) taskRef.cancelled = true
    }
    inflight.set(key, promise)
    return promise
  }

  const cancelPending = () => {
    while (queue.length > 0) {
      const task = queue.shift()
      if (task) {
        task.cancelled = true
        inflight.delete(task.key)
        task.resolve('')
      }
    }
  }

  const clear = () => {
    disposed = true
    cancelPending()
    cache.clear()
    inflight.clear()
  }

  const stats = () => ({
    active,
    queued: queue.length,
    cacheSize: cache.size,
    peakActive,
  })

  return {
    getCached,
    requestThumbnail,
    cancelPending,
    clear,
    stats,
  }
}
