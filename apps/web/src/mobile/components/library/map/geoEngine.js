/**
 * Amethyst Library Geographic Engine
 * Reusable geographic calculations, bounding-box sizing, soft resistance physics,
 * and PlaceScreen discovery/geocoding/action helpers.
 */

const PLACE_TYPES = new Set([
  'place',
  'destination',
  'restaurant',
  'cafe',
  'travel',
  'food',
  'spot',
  'hotel',
  'landmark',
  'park',
  'museum',
  'bar',
  'bakery',
])

const SOCIAL_POST_HOST_RE =
  /(?:^|\.)(?:instagram\.com|x\.com|twitter\.com|reddit\.com|tiktok\.com|threads\.net)$/i

const GENERIC_PLACE_LABELS = new Set([
  'place',
  'places',
  'saved place',
  'untitled',
  'untitled place',
  'plain link',
  'instagram reel',
  'instagram post',
  'reddit post',
  'x post',
  'post',
  'destination',
  'restaurant',
  'cafe',
  'travel',
  'food',
])

function parseJsonObject(value) {
  if (!value) return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }
  return typeof value === 'object' ? value : {}
}

function attrValue(attributes, name) {
  const found = Object.entries(attributes || {}).find(([key]) => key.toLowerCase() === name)
  return found ? String(found[1] ?? '').trim() : ''
}

function isValidLatLng(lat, lng) {
  return !isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

function parseCoordinatePair(raw) {
  if (Array.isArray(raw) && raw.length >= 2) {
    const lat = parseFloat(raw[0])
    const lng = parseFloat(raw[1])
    if (isValidLatLng(lat, lng)) return [lat, lng]
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parts = raw.split(/[,/]/).map((s) => parseFloat(s.trim()))
    if (parts.length >= 2 && isValidLatLng(parts[0], parts[1])) {
      return [parts[0], parts[1]]
    }
  }
  return null
}

function parseCoordsFromUrl(url) {
  if (!url || typeof url !== 'string') return null
  const atMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (atMatch) {
    const lat = parseFloat(atMatch[1])
    const lng = parseFloat(atMatch[2])
    if (isValidLatLng(lat, lng)) return [lat, lng]
  }
  const dMatch = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
  if (dMatch) {
    const lat = parseFloat(dMatch[1])
    const lng = parseFloat(dMatch[2])
    if (isValidLatLng(lat, lng)) return [lat, lng]
  }
  const qMatch = url.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (qMatch) {
    const lat = parseFloat(qMatch[1])
    const lng = parseFloat(qMatch[2])
    if (isValidLatLng(lat, lng)) return [lat, lng]
  }
  return null
}

function httpUrl(value) {
  const text = String(value || '').trim()
  return /^https?:\/\//i.test(text) ? text : ''
}

function normalizeUrlIdentity(rawUrl) {
  const valid = httpUrl(rawUrl)
  if (!valid) return ''
  try {
    const parsed = new URL(valid)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/'
    return `${host}${pathname}`
  } catch {
    return ''
  }
}

function isUsablePlaceText(value) {
  const text = String(value || '').trim()
  if (!text || text.length > 140 || text.includes('\n')) return false
  if (/^https?:\/\//i.test(text) || /https?:\/\//i.test(text)) return false
  if (/^@[\w.-]+$/i.test(text)) return false
  if (GENERIC_PLACE_LABELS.has(text.toLowerCase())) return false
  return true
}

/**
 * Extracts normalized [lat, lng] from an item or its entity attributes.
 * Returns null if no valid coordinates are found.
 */
export function extractCoords(item) {
  if (!item || typeof item !== 'object') return null

  const latProp = item.latitude ?? item.lat
  const lngProp = item.longitude ?? item.lng
  if (latProp != null && lngProp != null) {
    const lat = parseFloat(latProp)
    const lng = parseFloat(lngProp)
    if (isValidLatLng(lat, lng)) {
      return [lat, lng]
    }
  }

  const directPair = parseCoordinatePair(item.coords) || parseCoordinatePair(item.coordinates)
  if (directPair) return directPair

  const entity = parseJsonObject(item.entity)
  const entityLat = entity.latitude ?? entity.lat
  const entityLng = entity.longitude ?? entity.lng
  if (entityLat != null && entityLng != null) {
    const lat = parseFloat(entityLat)
    const lng = parseFloat(entityLng)
    if (isValidLatLng(lat, lng)) return [lat, lng]
  }

  const attributes = parseJsonObject(entity.attributes)
  const attrPair = parseCoordinatePair(attrValue(attributes, 'coordinates'))
  if (attrPair) return attrPair

  return parseCoordsFromUrl(item.url) || parseCoordsFromUrl(entity.url) || null
}

/**
 * Extracts a normalized location descriptor from a library item.
 */
export function extractLocationItem(item) {
  const coords = extractCoords(item)
  if (!coords) return null

  const entity = parseJsonObject(item.entity)
  const attributes = parseJsonObject(entity.attributes)
  const address = item.location || attrValue(attributes, 'location') || attrValue(attributes, 'address') || ''

  return {
    id: item.id,
    title: item.title || entity.title || 'Saved Place',
    coords, // [lat, lng]
    lngLat: [coords[1], coords[0]], // MapLibre convention [lng, lat]
    address,
    type: item.type || 'place',
    kind: item.kind || item.type || 'place',
    rawItem: item,
  }
}

/**
 * Collects all coordinate-bearing locations from a place item, place-typed resources,
 * and overview_block.places / overview_block.items.
 */
export function collectPlaceLocations(item, resources = []) {
  const collected = []
  const seenCoords = new Set()

  const pushLocation = (entry) => {
    if (!entry || !Array.isArray(entry.coords) || entry.coords.length !== 2) return
    const [lat, lng] = entry.coords
    if (!isValidLatLng(lat, lng)) return
    const coordKey = `${lat.toFixed(4)},${lng.toFixed(4)}`
    if (seenCoords.has(coordKey)) return
    seenCoords.add(coordKey)
    collected.push({
      ...entry,
      lngLat: [lng, lat],
    })
  }

  if (item && typeof item === 'object') {
    const entity = parseJsonObject(item.entity)
    const attributes = parseJsonObject(entity.attributes)
    const primaryCoords = extractCoords(item)
    if (primaryCoords) {
      const rawTitle = String(entity.title || item.title || '').trim()
      const title = rawTitle && !/^https?:\/\//i.test(rawTitle) ? rawTitle : 'Saved Place'
      const address =
        attrValue(attributes, 'location') ||
        attrValue(attributes, 'address') ||
        String(item.location || '').trim()
      pushLocation({
        id: item.id ?? 'place-primary',
        title,
        coords: primaryCoords,
        address,
        url: item.url || '',
        type: item.type || item.kind || 'place',
        isPrimary: true,
        rawItem: item,
      })
    }
  }

  if (Array.isArray(resources)) {
    resources.forEach((res, idx) => {
      if (!res || typeof res !== 'object') return
      const resType = String(res.type || '').trim().toLowerCase()
      if (resType && !PLACE_TYPES.has(resType)) return
      const coords = extractCoords(res)
      if (!coords) return
      pushLocation({
        id: res.id ?? `res-place-${idx}`,
        title: String(res.name || res.title || 'Place').trim(),
        coords,
        address: String(res.location || res.address || res.detail || '').trim(),
        url: res.url || '',
        type: resType || 'place',
        isPrimary: false,
        rawItem: res,
      })
    })
  }

  const extra = parseJsonObject(item?.extra_data)
  const overviewBlock =
    item?.overview_block && typeof item.overview_block === 'object'
      ? item.overview_block
      : parseJsonObject(extra.overview_block)

  if (Array.isArray(overviewBlock.places)) {
    overviewBlock.places.forEach((place, idx) => {
      if (!place || typeof place !== 'object') return
      const coords = extractCoords(place)
      if (!coords) return
      pushLocation({
        id: place.id ?? `ob-place-${idx}`,
        title: String(place.name || place.title || 'Place').trim(),
        coords,
        address: String(place.location || place.address || place.note || '').trim(),
        url: place.url || '',
        type: 'place',
        isPrimary: false,
        rawItem: place,
      })
    })
  }

  if (Array.isArray(overviewBlock.items)) {
    overviewBlock.items.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') return
      const kind = String(entry.kind || entry.type || overviewBlock.list_kind || '').trim().toLowerCase()
      if (!PLACE_TYPES.has(kind)) return
      const entityData = parseJsonObject(entry.entity_data)
      const entityAttrs = parseJsonObject(entityData.attributes)
      const merged = { ...entityData, ...entry, entity: entityData }
      const coords = extractCoords(merged)
      if (!coords) return
      pushLocation({
        id: entry.id ?? `ob-item-${idx}`,
        title: String(entry.title || entry.name || entityData.title || 'Place').trim(),
        coords,
        address: String(
          entityData.location ||
            entityData.address ||
            attrValue(entityAttrs, 'location') ||
            attrValue(entityAttrs, 'address') ||
            entry.location ||
            entry.address ||
            entry.subtitle ||
            '',
        ).trim(),
        url: entry.url || entityData.url || '',
        type: kind || 'place',
        isPrimary: false,
        rawItem: entry,
      })
    })
  }

  return collected
}

/**
 * Builds a structured Nominatim geocoding query strictly from place identifiers:
 * [attributes.location || attributes.address || item.location, item.title, entity.subtitle].
 * Never reads item.notes or long item.text captions.
 */
export function buildGeocodeQuery(item, attributes = {}) {
  if (!item || typeof item !== 'object') return ''
  const entity = parseJsonObject(item.entity)
  const attrs =
    attributes && typeof attributes === 'object' && Object.keys(attributes).length > 0
      ? attributes
      : parseJsonObject(entity.attributes)

  const candidates = [
    attrValue(attrs, 'location') || attrValue(attrs, 'address') || String(item.location || '').trim(),
    entity.title || item.title,
    entity.subtitle,
  ]

  const parts = []
  for (const candidate of candidates) {
    const clean = String(candidate || '').trim()
    if (!isUsablePlaceText(clean)) continue
    const lower = clean.toLowerCase()
    if (parts.some((existing) => existing.toLowerCase().includes(lower))) continue
    parts.push(clean)
  }

  return parts.join(', ')
}

/**
 * Filters entity.actions to keep only genuine place links (website, menu, reservation),
 * dropping links pointing to item.url, item.savedFrom.url, or social post URLs.
 */
export function filterPlaceActions(actions = [], item = null) {
  if (!Array.isArray(actions)) return []

  const excludedIdentities = new Set(
    [normalizeUrlIdentity(item?.url), normalizeUrlIdentity(item?.savedFrom?.url)].filter(Boolean),
  )
  const seenUrls = new Set()
  const filtered = []

  for (const action of actions) {
    const rawUrl = httpUrl(action?.url)
    if (!rawUrl) continue

    let parsed
    try {
      parsed = new URL(rawUrl)
    } catch {
      continue
    }

    const host = parsed.hostname.toLowerCase()
    if (SOCIAL_POST_HOST_RE.test(host)) continue

    const identity = normalizeUrlIdentity(rawUrl)
    if (identity && excludedIdentities.has(identity)) continue

    const exactKey = `${host.replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`
    if (seenUrls.has(exactKey)) continue
    seenUrls.add(exactKey)

    filtered.push({
      ...action,
      url: rawUrl,
    })
  }

  return filtered
}

/**
 * Calculates dynamic geographic bounds, center, zoom levels, and resistance constraints
 * for a list of locations or a single location.
 */
export function calculateContextBounds(locations = [], options = {}) {
  const valid = locations.filter((loc) => loc && Array.isArray(loc.coords) && loc.coords.length === 2)

  // Neutral world fallback if no valid locations
  if (valid.length === 0) {
    return {
      type: 'empty',
      center: [0, 20],
      initialZoom: 1.5,
      minZoom: 1,
      maxZoom: 18,
      bounds: null,
      allowedBounds: null,
      rubberbandBounds: null,
    }
  }

  // Single location context
  if (valid.length === 1) {
    const loc = valid[0]
    const [lat, lng] = loc.coords
    const center = [lng, lat] // [lng, lat]
    const initialZoom = options.singleZoom ?? 14

    // Bound radius around single place: ~0.12 deg (~13km) for allowed exploration
    const margin = 0.12
    const allowedBounds = [
      [lng - margin, lat - margin],
      [lng + margin, lat + margin],
    ]
    // Overscroll margin (rubberband zone): 40% beyond allowed bounds
    const overMargin = margin * 1.5
    const rubberbandBounds = [
      [lng - overMargin, lat - overMargin],
      [lng + overMargin, lat + overMargin],
    ]

    return {
      type: 'single',
      center,
      initialZoom,
      minZoom: 11,
      maxZoom: 19,
      bounds: allowedBounds,
      allowedBounds,
      rubberbandBounds,
    }
  }

  // Multiple locations: compute bounding box
  let minLat = Infinity
  let maxLat = -Infinity
  let minLng = Infinity
  let maxLng = -Infinity

  for (const loc of valid) {
    const [lat, lng] = loc.coords
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
    if (lng < minLng) minLng = lng
    if (lng > maxLng) maxLng = lng
  }

  const deltaLat = maxLat - minLat
  const deltaLng = maxLng - minLng
  const maxSpan = Math.max(deltaLat, deltaLng)

  // Calculate dynamic padding buffer (30% of span or at least 0.04 degrees)
  const paddingLat = Math.max(deltaLat * 0.3, 0.04)
  const paddingLng = Math.max(deltaLng * 0.3, 0.04)

  const centerLng = (minLng + maxLng) / 2
  const centerLat = (minLat + maxLat) / 2
  const center = [centerLng, centerLat]

  const fittedBounds = [
    [minLng, minLat],
    [maxLng, maxLat],
  ]

  const allowedBounds = [
    [minLng - paddingLng, minLat - paddingLat],
    [maxLng + paddingLng, maxLat + paddingLat],
  ]

  // Overscroll rubberband bounds (allows gentle overscroll before bouncing back)
  const overLat = paddingLat * 1.6
  const overLng = paddingLng * 1.6
  const rubberbandBounds = [
    [minLng - overLng, minLat - overLat],
    [maxLng + overLng, maxLat + overLat],
  ]

  // Adaptive zoom scale
  let minZoom = 2
  let initialZoom = 12

  if (maxSpan > 30) {
    // Multi-country / continental
    minZoom = 1
    initialZoom = 3
  } else if (maxSpan > 6) {
    // Multi-state / large country
    minZoom = 3
    initialZoom = 5.5
  } else if (maxSpan > 1.5) {
    // State / province scale
    minZoom = 5
    initialZoom = 7.5
  } else if (maxSpan > 0.3) {
    // Metro / multi-city region
    minZoom = 8
    initialZoom = 10.5
  } else {
    // Single city / localized area
    minZoom = 10
    initialZoom = 13.5
  }

  return {
    type: 'multiple',
    center,
    initialZoom,
    minZoom,
    maxZoom: 19,
    bounds: fittedBounds,
    allowedBounds,
    rubberbandBounds,
  }
}

/**
 * Checks if a [lng, lat] coordinate is outside a bounding box [[west, south], [east, north]].
 */
export function isOutsideBounds(lngLat, bounds) {
  if (!bounds || !lngLat) return false
  const [lng, lat] = [lngLat.lng ?? lngLat[0], lngLat.lat ?? lngLat[1]]
  const [[w, s], [e, n]] = bounds
  return lng < w || lng > e || lat < s || lat > n
}

/**
 * Clamps a [lng, lat] coordinate to the nearest boundary edge of bounds [[west, south], [east, north]].
 */
export function clampToBounds(lngLat, bounds) {
  if (!bounds || !lngLat) return lngLat
  const lng = lngLat.lng ?? lngLat[0]
  const lat = lngLat.lat ?? lngLat[1]
  const [[w, s], [e, n]] = bounds
  const clampedLng = Math.max(w, Math.min(e, lng))
  const clampedLat = Math.max(s, Math.min(n, lat))
  return [clampedLng, clampedLat]
}

/**
 * Calculates Euclidean distance between two [lng, lat] points in degrees.
 */
export function coordDistance(p1, p2) {
  if (!p1 || !p2) return 0
  const x1 = p1.lng ?? p1[0]
  const y1 = p1.lat ?? p1[1]
  const x2 = p2.lng ?? p2[0]
  const y2 = p2.lat ?? p2[1]
  return Math.hypot(x1 - x2, y1 - y2)
}
