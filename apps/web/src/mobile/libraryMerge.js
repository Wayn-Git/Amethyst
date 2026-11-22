/**
 * Merge a freshly pulled library list with cards saved on-device or in-flight.
 *
 * Local cards saved offline or synced to Drive have no PC backend confirmation yet.
 * Without local_only protection, stale sync responses from offline/reconnecting PC backends
 * drop them — the "processing disappears and comes back" bug.
 */

const PENDING_STATUSES = new Set(['processing', 'pending', 'received', 'enriching', 'queued'])

const normalizeUrl = (url) => (typeof url === 'string' ? url.trim().replace(/\/+$/, '') : '')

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
