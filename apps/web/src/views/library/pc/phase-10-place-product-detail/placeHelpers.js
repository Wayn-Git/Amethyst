/* Pure data-normalization helpers for Phase 10 (Place, PlacesMap, Product).
   Mirrors mobile PlaceScreen.jsx / PlacesMap.jsx / ProductScreen.jsx without touching mobile files. */

export const PLACE_PROGRESS_ORDER = ['unstarted', 'in_progress', 'completed']

export const PLACE_STATUS_LABELS = {
  unstarted: 'Want to go',
  in_progress: 'Planned',
  completed: 'Been there',
}

export const PRODUCT_STATUS_LABELS = {
  unstarted: 'Wishlist',
  in_progress: 'Ordered',
  completed: 'Owned',
}

export const PLACE_INFO_KEYS = [
  ['address', 'Address'],
  ['location', 'Address'],
  ['hours', 'Hours'],
  ['website', 'Website'],
  ['cuisine', 'Cuisine'],
  ['best for', 'Best for'],
]

export const PRODUCT_PRICE_KEYS = ['price', 'price_text', 'current price', 'cost', 'msrp', 'original price']

const KEY_OVERRIDES = { url: 'URL', asin: 'ASIN', sku: 'SKU', upc: 'UPC' }

export function parseEntity(raw) {
  let entity = raw
  if (typeof entity === 'string') {
    try {
      entity = JSON.parse(entity)
    } catch {
      entity = {}
    }
  }
  return entity && typeof entity === 'object' ? entity : {}
}

export function extractAttributes(entity) {
  const safe = parseEntity(entity)
  const merged = {
    ...(safe.attributes && typeof safe.attributes === 'object' ? safe.attributes : {}),
    ...Object.fromEntries(
      Object.entries(safe).filter(([k]) => !['attributes', 'actions', 'subtitle', 'title'].includes(k)),
    ),
  }
  const out = {}
  for (const [k, v] of Object.entries(merged)) {
    const key = String(k).trim().toLowerCase()
    const val = String(v ?? '').trim()
    if (key && val) out[key] = val
  }
  return out
}

export function httpUrl(value) {
  const text = String(value || '').trim()
  return /^https?:\/\//i.test(text) ? text : ''
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return String(url || '')
  }
}

export function humanizeKey(key) {
  const clean = String(key).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  const override = KEY_OVERRIDES[clean.toLowerCase()]
  if (override) return override
  return clean.replace(/\b\w/g, (char) => char.toUpperCase())
}

export function parseCoordsFromUrl(url) {
  if (!url) return null
  const atMatch = String(url).match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (atMatch) return [parseFloat(atMatch[1]), parseFloat(atMatch[2])]
  const dMatch = String(url).match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
  if (dMatch) return [parseFloat(dMatch[1]), parseFloat(dMatch[2])]
  const qMatch = String(url).match(/[?&](?:q|query|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (qMatch) return [parseFloat(qMatch[1]), parseFloat(qMatch[2])]
  return null
}

export function parseStoredCoords(item, attributes) {
  if (item?.latitude != null && item?.longitude != null) {
    const lat = parseFloat(item.latitude)
    const lng = parseFloat(item.longitude)
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) return [lat, lng]
  }
  if (item?.lat != null && item?.lng != null) {
    const lat = parseFloat(item.lat)
    const lng = parseFloat(item.lng)
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) return [lat, lng]
  }
  const raw = attributes?.coordinates
  if (raw) {
    const parts = String(raw).split(/[,/]/).map((s) => parseFloat(s.trim()))
    if (parts.length >= 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      return [parts[0], parts[1]]
    }
  }
  const content = String(item?.content || item?.text || '')
  const mdCoords = content.match(/\*\*Coordinates:\*\*\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i)
  if (mdCoords) {
    return [parseFloat(mdCoords[1]), parseFloat(mdCoords[2])]
  }
  return parseCoordsFromUrl(item?.url)
}

export function pickDirectionsLink(item, actions, coords) {
  const mapAction = (actions || []).find((a) => /direction|route/i.test(`${a?.label || ''} ${a?.url || ''}`))
  if (httpUrl(mapAction?.url)) return mapAction.url
  if (coords) {
    return `https://www.google.com/maps/dir/?api=1&destination=${coords[0]},${coords[1]}`
  }
  const query = [item?.title, item?.location].filter(Boolean).join(', ').trim()
  if (query) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`
  }
  return ''
}

export function pickMapLink(item, actions, coords) {
  const mapAction = (actions || []).find((a) => /map/i.test(`${a?.label || ''} ${a?.url || ''}`))
  if (httpUrl(mapAction?.url)) return mapAction.url
  if (httpUrl(item?.url) && /maps|goo\.gl|openstreetmap|waze/i.test(item.url)) return item.url
  if (coords) {
    return `https://www.google.com/maps/search/?api=1&query=${coords[0]},${coords[1]}`
  }
  const query = [item?.title, item?.location].filter(Boolean).join(', ').trim()
  if (query) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
  }
  return httpUrl(item?.url) || ''
}

export function normalizePlaceData(item) {
  if (!item) return null
  const entity = parseEntity(item.entity)
  const attributes = extractAttributes(entity)
  const actions = (Array.isArray(entity.actions) ? entity.actions : []).filter((a) => httpUrl(a?.url))
  const coords = parseStoredCoords(item, attributes)
  const address = attributes.address || attributes.location || item.location || ''

  const infoRows = []
  const seenLabels = new Set()
  for (const [key, label] of PLACE_INFO_KEYS) {
    const val = key === 'address' || key === 'location' ? address : attributes[key]
    if (val && !seenLabels.has(label)) {
      seenLabels.add(label)
      infoRows.push({ key, label, value: val })
    }
  }

  const typeValue = attributes.type || item.type || 'Place'
  const detailsRows = [{ label: 'Type', value: humanizeKey(typeValue) }]
  if (coords) {
    detailsRows.push({ label: 'Coordinates', value: `${coords[0].toFixed(5)}, ${coords[1].toFixed(5)}` })
  } else if (attributes.coordinates) {
    detailsRows.push({ label: 'Coordinates', value: attributes.coordinates })
  }

  const planContext = item.parent_item || item.source_item || null

  return {
    entity,
    attributes,
    actions,
    coords,
    subtitle: String(entity.subtitle || '').trim(),
    typeLabel: humanizeKey(typeValue),
    directionsLink: pickDirectionsLink(item, actions, coords),
    mapLink: pickMapLink(item, actions, coords),
    infoRows,
    detailsRows,
    planContext,
  }
}

export function normalizeProductData(item) {
  if (!item) return null
  const entity = parseEntity(item.entity)
  const attributes = extractAttributes(entity)

  let rawPrice = null
  for (const key of PRODUCT_PRICE_KEYS) {
    if (attributes[key]) {
      rawPrice = attributes[key]
      break
    }
  }
  const price = rawPrice
    ? /^[$€£¥]/.test(rawPrice) ? rawPrice : `$${rawPrice}`
    : null

  const meta = String(entity.subtitle || attributes.merchant || '').trim()
  const kvRows = Object.entries(attributes)
    .filter(([key]) => !PRODUCT_PRICE_KEYS.includes(key) && key !== 'target_price' && key !== 'price_alert')
    .map(([key, value]) => ({ label: humanizeKey(key), value }))

  const hasUrl = Boolean(httpUrl(item.url))
  const actions = (Array.isArray(entity.actions) ? entity.actions : []).filter((a) => httpUrl(a?.url))
  const shops = [
    ...(hasUrl ? [{ label: hostOf(item.url), url: item.url }] : []),
    ...actions.map((a) => ({ label: a.label || hostOf(a.url), url: a.url })),
  ]
  const seen = new Set()
  const shopRows = shops.filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)))

  const rawAlert = attributes.price_alert
  const priceAlertOn = Boolean(rawAlert && String(rawAlert).toLowerCase() !== 'false' && rawAlert !== '0')
  const rawTarget = attributes.target_price || item.target_price || null
  const targetPrice = rawTarget && !/^(true|false)$/i.test(String(rawTarget).trim()) ? String(rawTarget).trim() : null

  return {
    entity,
    attributes,
    price,
    meta,
    hasUrl,
    shopRows,
    kvRows,
    targetPrice,
    priceAlertOn,
  }
}
