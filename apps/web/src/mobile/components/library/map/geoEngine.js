/**
 * Amethyst Library Geographic Engine
 * Reusable geographic calculations, bounding-box sizing, and soft resistance physics.
 */

/**
 * Extracts normalized [lat, lng] from an item or its entity attributes.
 * Returns null if no valid coordinates are found.
 */
export function extractCoords(item) {
  if (!item) return null

  // Direct numeric or string lat/lng properties
  const latProp = item.latitude ?? item.lat
  const lngProp = item.longitude ?? item.lng
  if (latProp != null && lngProp != null) {
    const lat = parseFloat(latProp)
    const lng = parseFloat(lngProp)
    if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return [lat, lng]
    }
  }

  // Entity attributes coordinates string, e.g. "18.5204, 73.8567"
  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}
  const attributes = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}
  const rawCoord = Object.entries(attributes).find(([k]) => k.toLowerCase() === 'coordinates')?.[1]
  if (rawCoord && typeof rawCoord === 'string') {
    const parts = rawCoord.split(/[,/]/).map((s) => parseFloat(s.trim()))
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      if (parts[0] >= -90 && parts[0] <= 90 && parts[1] >= -180 && parts[1] <= 180) {
        return [parts[0], parts[1]]
      }
    }
  }

  // URL parsing fallback (Google Maps @lat,lng or !3dlat!4dlng)
  const url = item.url || ''
  if (url) {
    const atMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
    if (atMatch) {
      const lat = parseFloat(atMatch[1])
      const lng = parseFloat(atMatch[2])
      if (!isNaN(lat) && !isNaN(lng)) return [lat, lng]
    }
    const dMatch = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
    if (dMatch) {
      const lat = parseFloat(dMatch[1])
      const lng = parseFloat(dMatch[2])
      if (!isNaN(lat) && !isNaN(lng)) return [lat, lng]
    }
    const qMatch = url.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/)
    if (qMatch) {
      const lat = parseFloat(qMatch[1])
      const lng = parseFloat(qMatch[2])
      if (!isNaN(lat) && !isNaN(lng)) return [lat, lng]
    }
  }

  return null
}

/**
 * Extracts a normalized location descriptor from a library item.
 */
export function extractLocationItem(item) {
  const coords = extractCoords(item)
  if (!coords) return null

  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}
  const attributes = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}
  const address = item.location || attributes.location || attributes.address || ''

  return {
    id: item.id,
    title: item.title || 'Saved Place',
    coords, // [lat, lng]
    lngLat: [coords[1], coords[0]], // MapLibre convention [lng, lat]
    address,
    type: item.type || 'place',
    kind: item.kind || item.type || 'place',
    rawItem: item,
  }
}

/**
 * Calculates dynamic geographic bounds, center, zoom levels, and resistance constraints
 * for a list of locations or a single location.
 */
export function calculateContextBounds(locations = [], options = {}) {
  const valid = locations.filter((loc) => loc && Array.isArray(loc.coords) && loc.coords.length === 2)

  // Fallback if no valid locations
  if (valid.length === 0) {
    const fallbackCenter = [73.8567, 18.5204] // Default center [lng, lat]
    return {
      type: 'empty',
      center: fallbackCenter,
      initialZoom: 12,
      minZoom: 2,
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
    [minLng - overLat, minLat - overLat],
    [maxLng + overLat, maxLat + overLat],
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

