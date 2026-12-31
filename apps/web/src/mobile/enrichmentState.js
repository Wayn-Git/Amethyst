import { safeStorage } from '../lib/storage.js'

const STORAGE_KEY = 'amethyst.active_enrichments'
const ACTIVE_GRACE_MS = 8 * 1000
const ACTIVE_TTL_MS = 150 * 1000
const inFlightEnrichKeys = new Set()

function readMap() {
  try {
    const raw = safeStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const now = Date.now()
    const pruned = {}
    for (const [k, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && now - ts < ACTIVE_TTL_MS) {
        pruned[k] = ts
      }
    }
    return pruned
  } catch {
    return {}
  }
}

function writeMap(map) {
  try {
    safeStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {}
}

export function buildEnrichmentKeys(itemOrId) {
  if (!itemOrId) return []
  if (typeof itemOrId === 'string' || typeof itemOrId === 'number') {
    const s = String(itemOrId).trim()
    return s ? [`id:${s}`] : []
  }
  const keys = []
  if (itemOrId.id != null) keys.push(`id:${String(itemOrId.id).trim()}`)
  if (itemOrId.backend_id != null) keys.push(`id:${String(itemOrId.backend_id).trim()}`)
  if (itemOrId.realId != null) keys.push(`id:${String(itemOrId.realId).trim()}`)
  const url = String(itemOrId.canonicalUrl || itemOrId.url || '').split('?')[0].replace(/\/+$/, '').toLowerCase()
  if (url) keys.push(`url:${url}`)
  return [...new Set(keys)]
}

export function isInFlightEnrich(itemOrId) {
  const keys = buildEnrichmentKeys(itemOrId)
  return keys.some((k) => inFlightEnrichKeys.has(k))
}

export function markItemEnriching(itemOrId) {
  const keys = buildEnrichmentKeys(itemOrId)
  if (keys.length === 0) return
  const map = readMap()
  const now = Date.now()
  for (const k of keys) {
    inFlightEnrichKeys.add(k)
    map[k] = now
  }
  writeMap(map)
}

export function clearItemEnriching(itemOrId) {
  const keys = buildEnrichmentKeys(itemOrId)
  if (keys.length === 0) return
  const map = readMap()
  let changed = false
  for (const k of keys) {
    if (inFlightEnrichKeys.has(k)) {
      inFlightEnrichKeys.delete(k)
    }
    if (k in map) {
      delete map[k]
      changed = true
    }
  }
  if (changed) writeMap(map)
}

export function isItemActivelyEnriching(itemOrId) {
  const keys = buildEnrichmentKeys(itemOrId)
  if (keys.length === 0) return false
  if (keys.some((k) => inFlightEnrichKeys.has(k))) return true
  const map = readMap()
  const now = Date.now()
  return keys.some((k) => typeof map[k] === 'number' && now - map[k] < ACTIVE_GRACE_MS)
}

export function getActiveEnrichments() {
  return readMap()
}
