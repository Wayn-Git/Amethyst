/**
 * Merge a freshly pulled library list with cards saved on-device or in-flight.
 *
 * Local cards saved offline or synced to Drive have no PC backend confirmation yet.
 * Without local_only protection, stale sync responses from offline/reconnecting PC backends
 * drop them — the "processing disappears and comes back" bug.
 */

const PENDING_STATUSES = new Set(['processing', 'pending', 'received', 'enriching', 'queued'])

const TRACKING_QUERY_PARAMS = new Set([
  'igsh', 'img_index', 'xtok', 'mdxt', 'cplk', 'vrfl', 'dlrf', 'psln',
  'jplx', 'stkn', 'knvt', 'lqvp', 'gwpx', 'fbclid', 'gclid', 'dpr',
  'ref', 'ref_src', 'ref_url', 'source', 'obrf', 't', 's', 'si',
  'feature', 'context', 'mibextid', 'sender_device', 'rdid', 'share_id',
  'trk', 'trkid', 'lipi', 'lici', 'midtoken', 'midsig', 'otptoken', 'a',
])

const normalizeUrl = (url) => {
  if (typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  try {
    const u = new URL(trimmed)
    const host = u.hostname.toLowerCase()
    if (host === 'twitter.com' || host === 'www.twitter.com' || host === 'mobile.twitter.com' || host === 'www.x.com') {
      u.hostname = 'x.com'
    } else if (host === 'instagram.com' || host === 'instagr.am') {
      u.hostname = 'www.instagram.com'
    }
    if (u.hostname === 'www.instagram.com') {
      u.pathname = u.pathname.replace(/^\/share\/p\//, '/p/').replace(/^\/share\/reel\//, '/reel/')
      if (/^\/(?:p|reel|reels|tv)\//.test(u.pathname)) {
        u.search = ''
      }
    }
    for (const k of Array.from(u.searchParams.keys())) {
      if (k.toLowerCase().startsWith('utm_') || TRACKING_QUERY_PARAMS.has(k.toLowerCase())) {
        u.searchParams.delete(k)
      }
    }
    return u.toString().replace(/\/+$/, '')
  } catch {
    return trimmed.replace(/\/+$/, '')
  }
}

const getTimestamp = (item) => {
  const ts = new Date(item?.created_at || item?.savedAt || 0).getTime()
  return Number.isFinite(ts) ? ts : 0
}

export function mergeOptimisticItems(currentItems, incomingItems) {
  const current = currentItems || []
  const incoming = incomingItems || []

  if (!incoming.length) return current
  if (!current.length) return incoming

  const now = Date.now()
  const ageMs = (item) => {
    const ts = getTimestamp(item)
    return ts ? now - ts : Infinity
  }

  // 1. Identify local items that must survive a stale/offline PC sync
  const localProtected = current.filter((it) => {
    // Explicitly created/saved on mobile or Drive and not yet confirmed by PC backend
    if (it.local_only || it.synced_to_backend === false || it.is_offline || (typeof it.id === 'string' && it.id.length === 16 && !it.backend_id)) {
      return true
    }

    // In-flight enriching or deleting items must never vanish
    if (it.is_enriching || it.is_deleting) return true

    // Optimistic placeholders (short TTL so abandoned ones don't stick forever)
    if (it.is_optimistic) return ageMs(it) < 120000

    // In-flight pipeline items
    if (PENDING_STATUSES.has(it.status)) return ageMs(it) < 600000

    return false
  })

  if (!localProtected.length) return incoming

  // 2. Index local protected items by id and normalized url for O(1) lookup
  const localById = new Map()
  const localByUrl = new Map()
  for (const item of localProtected) {
    if (item.id) localById.set(String(item.id), item)
    const normUrl = normalizeUrl(item.url || item.canonicalUrl)
    if (normUrl) localByUrl.set(normUrl, item)
  }

  // 3. Reconcile incoming items against local items
  const matchedLocalIds = new Set()
  const matchedLocalUrls = new Set()

  const reconciledIncoming = incoming.map((inc) => {
    const normUrl = normalizeUrl(inc.url || inc.canonicalUrl)
    const localMatch =
      (inc.id && localById.get(String(inc.id))) ||
      (normUrl && localByUrl.get(normUrl))

    if (!localMatch) return inc

    if (localMatch.id) matchedLocalIds.add(String(localMatch.id))
    if (normUrl) matchedLocalUrls.add(normUrl)

    const incomingIsStale = PENDING_STATUSES.has(inc.status) && localMatch.status === 'ready'
    if (incomingIsStale) {
      return { ...inc, ...localMatch, id: inc.id || localMatch.id }
    }

    return inc
  })

  // 4. Keep local items that haven't appeared in incomingItems yet
  const unmergedLocal = localProtected.filter((opt) => {
    const normUrl = normalizeUrl(opt.url || opt.canonicalUrl)
    const matchedById = opt.id && matchedLocalIds.has(String(opt.id))
    const matchedByUrl = normUrl && matchedLocalUrls.has(normUrl)
    return !matchedById && !matchedByUrl
  })

  // 5. Combine and sort newest-first
  return [...unmergedLocal, ...reconciledIncoming].sort(
    (a, b) => getTimestamp(b) - getTimestamp(a)
  )
}

const isPendingItem = (item) =>
  Boolean(item && (PENDING_STATUSES.has(item.status) || item.is_optimistic))

const hasText = (val) => typeof val === 'string' && val.trim().length > 0

const isUrlLikeTitle = (title) =>
  typeof title === 'string' && /^https?:\/\//i.test(title.trim())

function mergeHydratedMatch(baseItem, incomingItem) {
  const basePending = isPendingItem(baseItem)
  const incomingPending = isPendingItem(incomingItem)

  if (basePending && !incomingPending) {
    return {
      ...baseItem,
      ...incomingItem,
      id: baseItem.id ?? incomingItem.id,
      backend_id: incomingItem.backend_id || baseItem.backend_id || null,
      status: incomingItem.status || 'ready',
      is_optimistic: false,
      local_only: Boolean(incomingItem.local_only && !incomingItem.backend_id && !baseItem.backend_id),
      title: hasText(incomingItem.title) && !isUrlLikeTitle(incomingItem.title)
        ? incomingItem.title
        : (baseItem.title || incomingItem.title || ''),
      summary: hasText(incomingItem.summary) ? incomingItem.summary : (baseItem.summary || ''),
      notes: hasText(incomingItem.notes) ? incomingItem.notes : (baseItem.notes || ''),
      caption: hasText(incomingItem.caption) ? incomingItem.caption : (baseItem.caption || ''),
      thumbnail_url: incomingItem.thumbnail_url || baseItem.thumbnail_url || null,
      tags: (Array.isArray(incomingItem.tags) && incomingItem.tags.length > 0)
        ? incomingItem.tags
        : (baseItem.tags || []),
      resources: (Array.isArray(incomingItem.resources) && incomingItem.resources.length > 0)
        ? incomingItem.resources
        : (baseItem.resources || []),
    }
  }

  if (!basePending && incomingPending) {
    return baseItem
  }

  const baseSummary = hasText(baseItem.summary) ? baseItem.summary : ''
  const incSummary = hasText(incomingItem.summary) ? incomingItem.summary : ''
  const bestSummary = incSummary.length >= baseSummary.length ? (incSummary || baseSummary) : baseSummary

  const bestTitle =
    hasText(incomingItem.title) && !isUrlLikeTitle(incomingItem.title) &&
    (!hasText(baseItem.title) || isUrlLikeTitle(baseItem.title))
      ? incomingItem.title
      : (baseItem.title || incomingItem.title || '')

  const backendId = incomingItem.backend_id || baseItem.backend_id || null

  return {
    ...baseItem,
    ...incomingItem,
    id: baseItem.id ?? incomingItem.id,
    backend_id: backendId,
    status: incomingItem.status || baseItem.status || 'ready',
    is_optimistic: (basePending && incomingPending)
      ? Boolean(incomingItem.is_optimistic ?? baseItem.is_optimistic)
      : false,
    local_only: Boolean(baseItem.local_only && incomingItem.local_only && !backendId),
    title: bestTitle,
    summary: bestSummary,
    notes: hasText(incomingItem.notes) ? incomingItem.notes : (baseItem.notes || ''),
    caption: hasText(incomingItem.caption) ? incomingItem.caption : (baseItem.caption || ''),
    thumbnail_url: incomingItem.thumbnail_url || baseItem.thumbnail_url || null,
    drive_file_id: incomingItem.drive_file_id || baseItem.drive_file_id || null,
    drive_web_url: incomingItem.drive_web_url || baseItem.drive_web_url || null,
    drive_sync_status: incomingItem.drive_sync_status || baseItem.drive_sync_status || null,
    tags: (Array.isArray(incomingItem.tags) && incomingItem.tags.length > 0)
      ? incomingItem.tags
      : (baseItem.tags || []),
    resources: (Array.isArray(incomingItem.resources) && incomingItem.resources.length > 0)
      ? incomingItem.resources
      : (baseItem.resources || []),
  }
}

function getItemKeys(item) {
  const keys = []
  if (item?.id != null) keys.push(`id:${String(item.id)}`)
  if (item?.backend_id != null) keys.push(`bid:${String(item.backend_id)}`)
  const normUrl = normalizeUrl(item?.url || item?.canonicalUrl).toLowerCase()
  if (normUrl) keys.push(`url:${normUrl}`)
  return keys
}

/**
 * Reconcile background-hydrated saved items against existing base library items
 * by id, backend_id, and normalized URL without leaving stale processing cards
 * or creating duplicate cards across local/backend IDs.
 */
export function reconcileHydratedLibraryItems(mappedSaved = [], baseItems = []) {
  const saved = (mappedSaved || []).filter(Boolean)
  const base = (baseItems || []).filter(Boolean)

  if (!saved.length) return base
  if (!base.length) return saved

  // Deduplicate saved items first (by id / backend_id / normalized url)
  const dedupedSaved = []
  const savedKeyToIdx = new Map()
  for (const item of saved) {
    const keys = getItemKeys(item)
    let existingIdx = -1
    for (const k of keys) {
      if (savedKeyToIdx.has(k)) {
        existingIdx = savedKeyToIdx.get(k)
        break
      }
    }
    if (existingIdx >= 0) {
      const merged = mergeHydratedMatch(dedupedSaved[existingIdx], item)
      dedupedSaved[existingIdx] = merged
      for (const k of getItemKeys(merged)) savedKeyToIdx.set(k, existingIdx)
    } else {
      const idx = dedupedSaved.length
      dedupedSaved.push(item)
      for (const k of keys) savedKeyToIdx.set(k, idx)
    }
  }

  // Index base items by id, backend_id (also matching base.id as backend_id), and normalized url
  const baseKeyToIdx = new Map()
  const registerBaseKeys = (item, idx) => {
    for (const k of getItemKeys(item)) baseKeyToIdx.set(k, idx)
    // A base item loaded from PC backend has backend id in item.id; allow matching incoming backend_id
    if (item?.id != null && !baseKeyToIdx.has(`bid:${String(item.id)}`)) {
      baseKeyToIdx.set(`bid:${String(item.id)}`, idx)
    }
  }

  const reconciledBase = base.map((item, idx) => {
    registerBaseKeys(item, idx)
    return item
  })

  const extraSaved = []
  for (const savedItem of dedupedSaved) {
    const keys = getItemKeys(savedItem)
    // Also match savedItem.id against baseItem.backend_id if baseItem had a local id and savedItem has backend id
    if (savedItem?.id != null) keys.push(`bid:${String(savedItem.id)}`)

    let matchIdx = -1
    for (const k of keys) {
      if (baseKeyToIdx.has(k)) {
        matchIdx = baseKeyToIdx.get(k)
        break
      }
    }

    if (matchIdx >= 0) {
      const updated = mergeHydratedMatch(reconciledBase[matchIdx], savedItem)
      reconciledBase[matchIdx] = updated
      registerBaseKeys(updated, matchIdx)
    } else {
      extraSaved.push(savedItem)
    }
  }

  return [...extraSaved, ...reconciledBase].sort(
    (a, b) => getTimestamp(b) - getTimestamp(a)
  )
}

/**
 * Pick and merge the freshest matching record among localStorage and IndexedDB candidates.
 */
export function pickFresherLibraryItem(candidates = []) {
  const valid = (candidates || []).filter(Boolean)
  if (valid.length === 0) return null
  if (valid.length === 1) return valid[0]

  const scoreItem = (it) => {
    let score = 0
    if (it.status === 'ready') score += 100
    else if (!PENDING_STATUSES.has(it.status) && it.status !== 'failed') score += 50
    if (!it.is_optimistic) score += 20
    if (it.backend_id) score += 15
    if (hasText(it.summary)) score += 10 + Math.min(20, Math.floor(it.summary.trim().length / 50))
    if (hasText(it.title) && !isUrlLikeTitle(it.title)) score += 5
    if (it.thumbnail_url) score += 3
    return score
  }

  const ranked = [...valid].sort((a, b) => scoreItem(a) - scoreItem(b))
  let merged = { ...ranked[0] }
  for (let i = 1; i < ranked.length; i++) {
    merged = mergeHydratedMatch(merged, ranked[i])
  }
  return merged
}

/**
 * Resolve a library item by id across localStorage and IndexedDB, preferring fresher IDB records.
 */
export async function resolveLibraryItemById(
  openItemId,
  { loadSavedItems, readStorageArray, loadSavedItemsFromDb, loadCachedLibraryFromDb } = {}
) {
  if (!openItemId) return null
  const targetId = String(openItemId)
  const collectMatches = (list) =>
    Array.isArray(list)
      ? list.filter((it) => it && (String(it.id) === targetId || (it.backend_id != null && String(it.backend_id) === targetId)))
      : []

  const localCandidates = [
    ...collectMatches(loadSavedItems?.()),
    ...collectMatches(readStorageArray?.('amethyst_saved_items')),
    ...collectMatches(readStorageArray?.('amethyst.cached_library')),
  ]

  let idbCandidates = []
  try {
    const [idbSaved, idbCached] = await Promise.all([
      Promise.resolve(loadSavedItemsFromDb?.()).catch(() => []),
      Promise.resolve(loadCachedLibraryFromDb?.()).catch(() => []),
    ])
    idbCandidates = [...collectMatches(idbSaved), ...collectMatches(idbCached)]
  } catch {}

  const best = pickFresherLibraryItem([...localCandidates, ...idbCandidates])
  if (!best) return null

  return {
    ...best,
    url: best.canonicalUrl || best.url,
    title: best.title || (best.caption ? best.caption.slice(0, 80) : (best.url || 'Saved item')),
    kind: best.mediaType === 'video' ? 'video' : (best.kind || 'article'),
    resources: best.resources || best.slides || [],
  }
}

/**
 * Reconcile persistent mobile saved_items against an authoritative full library snapshot
 * from PC or Google Drive:
 * - Binds backend_id and clears local_only when a mobile save matches by id, uuid, or normalized URL.
 * - Drops backend-synced rows that were deleted/deduped on PC or Drive.
 * - Returns genuine unsynced local-only entries that still need upload to PC/Drive.
 */
export function reconcileSavedItemsWithServer(savedItems = [], serverItems = [], isTombstonedFn = null) {
  const saved = Array.isArray(savedItems) ? savedItems : []
  const server = Array.isArray(serverItems) ? serverItems : []
  if (!server.length) {
    return { nextSaved: saved, toPush: [], changed: false }
  }

  const byId = new Map()
  const byUuid = new Map()
  const byUrl = new Map()
  const byNoteKey = new Map()
  const buildNoteKey = (it) => {
    if (!it || normalizeUrl(it.url || it.canonicalUrl)) return ''
    const title = String(it.title || '').trim().toLowerCase()
    if (!title) return ''
    const k = String(it.kind || 'note').trim().toLowerCase()
    return `${k}:${title}`
  }
  for (const srv of server) {
    if (!srv || srv.id == null) continue
    byId.set(String(srv.id), srv)
    if (srv.uuid) byUuid.set(String(srv.uuid), srv)
    const nu = normalizeUrl(srv.url || srv.canonicalUrl).toLowerCase()
    if (nu) byUrl.set(nu, srv)
    const nk = buildNoteKey(srv)
    if (nk && !byNoteKey.has(nk)) byNoteKey.set(nk, srv)
  }

  const nextSaved = []
  const toPush = []
  const seenServerIds = new Set()
  const seenPushKeys = new Set()
  let changed = false

  for (const item of saved) {
    if (!item || item.id == null) {
      changed = true
      continue
    }
    if (isTombstonedFn && isTombstonedFn(item.id, item.url)) {
      changed = true
      continue
    }

    const nu = normalizeUrl(item.url || item.canonicalUrl).toLowerCase()
    const nk = buildNoteKey(item)
    const match =
      byId.get(String(item.id)) ||
      (item.backend_id != null ? byId.get(String(item.backend_id)) : null) ||
      (item.uuid ? byUuid.get(String(item.uuid)) : null) ||
      (nu ? byUrl.get(nu) : null) ||
      (nk ? byNoteKey.get(nk) : null)

    if (match) {
      const mId = String(match.id)
      if (seenServerIds.has(mId)) {
        changed = true
        continue
      }
      seenServerIds.add(mId)
      const needsBind = item.backend_id !== match.id || Boolean(item.local_only) || Boolean(item.is_offline)
      if (needsBind) changed = true
      nextSaved.push(
        needsBind
          ? { ...item, backend_id: match.id, local_only: false, is_offline: false, synced_to_backend: true }
          : item
      )
      continue
    }

    const idStr = String(item.id)
    const looksNumericServerId = /^\d+$/.test(idStr)
    const isOfflineCreated =
      Boolean(item.local_only) ||
      Boolean(item.is_offline) ||
      (typeof item.id === 'string' && item.id.length === 16 && !item.backend_id) ||
      idStr.startsWith('local-')

    // Drop items that were previously synced/numeric on PC/Drive and no longer exist there
    if (!isOfflineCreated || (item.backend_id != null && !item.local_only) || looksNumericServerId) {
      changed = true
      continue
    }

    const pushKey = nu || nk || idStr
    if (seenPushKeys.has(pushKey)) {
      changed = true
      continue
    }
    seenPushKeys.add(pushKey)

    nextSaved.push(item)
    if (!item.is_enriching && !item.is_deleting) {
      toPush.push(item)
    }
  }

  return { nextSaved, toPush, changed }
}
