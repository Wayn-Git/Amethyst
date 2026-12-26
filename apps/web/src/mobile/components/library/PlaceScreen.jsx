/* Place detail screen — library revamp §8.10 (docs/agent-context/sections/library-revamp-design.md).
   Renders live item data only: sections without data are hidden. */

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BLUE,
  CARD_SHADOW,
  DEEP_BLUE,
  INK,
  KIND_META,
  MUTED,
  STATUS_LABELS,
  canonicalKind,
  statusLabelFor,
} from './tokens.js'
import { openUrl } from '../../../api.js'
import AmethystMap from './map/AmethystMap.jsx'
import {
  buildGeocodeQuery,
  collectPlaceLocations,
  filterPlaceActions,
} from './map/geoEngine.js'
import './place.css'

export { buildGeocodeQuery, filterPlaceActions }

const httpUrl = (value) => {
  const text = String(value || '').trim()
  return /^https?:\/\//i.test(text) ? text : ''
}

const hostOf = (value) => {
  const valid = httpUrl(value)
  if (!valid) return ''
  try {
    return new URL(valid).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

const PROGRESS_ORDER = ['unstarted', 'in_progress', 'completed']

const PLACE_TYPES = ['place', 'destination', 'restaurant', 'cafe', 'travel', 'food']
const FOOD_TYPES = ['restaurant', 'cafe', 'food']

/* Attribute rows (§8.10.6): attribute key → tile icon. */
const INFO_ROWS = [
  ['cuisine', 'utensils'],
  ['hours', 'clock'],
  ['best for', 'sparkle'],
  ['location', 'pin'],
  ['website', 'globe'],
]

const INFO_ICONS = {
  utensils: UtensilsIcon,
  clock: ClockIcon,
  sparkle: SparkleIcon,
  pin: PinIcon,
  globe: GlobeIcon,
}

const svgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}

function PinIcon({ size = 18, width = 2 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  )
}

function ClockIcon({ size = 18, width = 2 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

function GlobeIcon({ size = 18, width = 2 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.6 2.6 2.6 15.4 0 18M12 3c-2.6 2.6-2.6 15.4 0 18" />
    </svg>
  )
}

function UtensilsIcon({ size = 18, width = 2 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M5 3v5a2 2 0 0 0 2 2 2 2 0 0 0 2-2V3" />
      <path d="M7 10v11" />
      <path d="M16 3c-1.6 1.6-1.6 7.4 0 9v9" />
    </svg>
  )
}

function SparkleIcon({ size = 18, width = 2 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
    </svg>
  )
}

function ShopIcon({ size = 22, width = 2 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M4 9l1.2-5h13.6L20 9" />
      <path d="M4 9h16v2a3 3 0 0 1-6 0 3 3 0 0 1-5.9 0A3 3 0 0 1 4 11V9z" />
      <path d="M5 13.5V20h14v-6.5" />
      <path d="M10 20v-4.5h4V20" />
    </svg>
  )
}

function SendIcon({ size = 18, width = 2.4 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M22 2L11 13" />
      <path d="M22 2l-7 20-4-9-9-4 20-7z" />
    </svg>
  )
}

function ArrowUpRightIcon({ size = 16, width = 2.4 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M7 17L17 7" />
      <path d="M9 7h8v8" />
    </svg>
  )
}

function ChevronRightIcon({ size = 18, width = 2.4 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M9 18l6-6-6-6" />
    </svg>
  )
}

function CloseIcon({ size = 18, width = 2.4 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M18 6L6 18" />
      <path d="M6 6l12 12" />
    </svg>
  )
}

function LinkIcon({ size = 20, width = 2 }) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={width}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  )
}

function attrValue(attributes, name) {
  const found = Object.entries(attributes || {}).find(([key]) => key.toLowerCase() === name)
  return found ? String(found[1] ?? '').trim() : ''
}

function pickDirectionsLink(actions, coords, queryFallback) {
  const mapAction = (actions || []).find((action) => /direction|route/i.test(`${action?.label || ''} ${action?.url || ''}`))
  if (httpUrl(mapAction?.url)) return mapAction.url
  if (Array.isArray(coords) && coords.length === 2) {
    return `https://www.google.com/maps/dir/?api=1&destination=${coords[0]},${coords[1]}`
  }
  const cleanQuery = String(queryFallback || '').trim()
  if (cleanQuery) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(cleanQuery)}`
  }
  return ''
}

function pickMapLink(item, actions, coords, queryFallback) {
  const mapAction = (actions || []).find((action) => /map/i.test(`${action?.label || ''} ${action?.url || ''}`))
  if (httpUrl(mapAction?.url)) return mapAction.url
  if (httpUrl(item?.url) && /maps|goo\.gl|openstreetmap|waze/i.test(item.url)) return item.url
  if (Array.isArray(coords) && coords.length === 2) {
    return `https://www.google.com/maps/search/?api=1&query=${coords[0]},${coords[1]}`
  }
  const cleanQuery = String(queryFallback || '').trim()
  if (cleanQuery) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanQuery)}`
  }
  return ''
}

function InteractiveMapHero({
  locations,
  selectedId,
  onSelectLocation,
  onExpand,
  mapLink,
  onOpenLink,
  placeName,
  subtitle,
  locationText,
}) {
  if (!locations || locations.length === 0) {
    const contextLine = locationText || subtitle || (placeName && placeName !== 'Untitled place' ? placeName : '')
    return (
      <div className="pl-hero pl-hero-empty">
        <div className="pl-hero-empty-grid" aria-hidden="true" />
        <div className="pl-hero-empty-body">
          <div className="pl-hero-empty-badge">
            <PinIcon size={20} width={2.1} />
          </div>
          <div className="pl-hero-empty-title">Location pin unavailable</div>
          {contextLine && (
            <div className="pl-hero-empty-sub">{contextLine}</div>
          )}
          {mapLink && (
            <motion.button
              type="button"
              className="pl-glass pl-hero-empty-btn"
              whileTap={{ scale: 0.96 }}
              onClick={() => onOpenLink(mapLink)}
            >
              <span>Search in Maps</span>
              <ArrowUpRightIcon size={14} width={2.3} />
            </motion.button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="pl-hero">
      <AmethystMap
        locations={locations}
        selectedId={selectedId}
        onSelectLocation={onSelectLocation}
        onExpand={onExpand}
        initialStyle="liberty"
        showControls={true}
        showRecenter={true}
        showStyleSwitcher={true}
        showPreviewSheet={false}
        externalLink={mapLink ? { url: mapLink, label: 'Open in Maps', onClick: onOpenLink } : null}
      />
    </div>
  )
}

export default function PlaceScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onReEnrich,
  onOpenLink,
  onBackToParent,
  showToast,
}) {
  const toast = showToast || (() => {})
  const handleOpenLink = (url) => {
    const valid = httpUrl(url)
    if (!valid) return
    if (onOpenLink) {
      onOpenLink(valid)
    } else {
      openUrl(valid)
    }
  }

  const entity = useMemo(() => {
    let raw = item?.entity
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw) } catch { raw = {} }
    }
    return raw && typeof raw === 'object' ? raw : {}
  }, [item?.entity])

  const attributes = useMemo(
    () => ({
      ...(entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}),
      ...Object.fromEntries(
        Object.entries(entity).filter(([k]) => !['attributes', 'actions', 'subtitle', 'title'].includes(k))
      ),
    }),
    [entity],
  )

  const actions = useMemo(() => filterPlaceActions(entity.actions, item), [entity.actions, item])
  const kind = KIND_META[canonicalKind(item?.type || item?.kind || 'place')] || KIND_META.place
  const subtitle = String(entity.subtitle || '').trim()
  const canUpdate = Boolean(onUpdate && item?.id != null)
  const locationFromAttr = attrValue(attributes, 'location') || attrValue(attributes, 'address')

  const baseLocations = useMemo(() => collectPlaceLocations(item, resources), [item, resources])
  const geocodeQuery = useMemo(() => buildGeocodeQuery(item, attributes), [item, attributes])

  const itemKey = `${item?.id ?? ''}:${item?.title ?? ''}`
  const [geocodeState, setGeocodeState] = useState(null)
  const [selectionState, setSelectionState] = useState({ key: itemKey, id: null })
  const [expandedKey, setExpandedKey] = useState(null)

  const geocodedCoords = geocodeState?.key === itemKey ? geocodeState.coords : null
  const detectedAddress = geocodeState?.key === itemKey ? geocodeState.address : ''
  const selectedLocationId = selectionState.key === itemKey ? selectionState.id : null
  const setSelectedLocationId = (id) => setSelectionState({ key: itemKey, id })
  const mapExpanded = expandedKey === itemKey
  const setMapExpanded = (open) => setExpandedKey(open ? itemKey : null)

  // Structured geocoding effect when no stored or resource coordinates exist
  useEffect(() => {
    if (baseLocations.length > 0 || geocodedCoords) return
    if (!geocodeQuery || geocodeQuery.length < 3) return

    let active = true
    const timer = setTimeout(() => {
      fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(geocodeQuery)}&limit=1`, {
        headers: { 'Accept-Language': 'en' },
      })
        .then((res) => res.json())
        .then((data) => {
          if (!active || !Array.isArray(data) || !data.length) return
          const lat = parseFloat(data[0].lat)
          const lon = parseFloat(data[0].lon)
          if (!isNaN(lat) && !isNaN(lon)) {
            setGeocodeState({
              key: itemKey,
              coords: [lat, lon],
              address: data[0].display_name || '',
            })
            if (canUpdate && !item?.latitude) {
              onUpdate({
                latitude: lat,
                longitude: lon,
                location: data[0].display_name || undefined,
              }).catch(() => {})
            }
          }
        })
        .catch(() => {})
    }, 400)

    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [baseLocations.length, geocodedCoords, geocodeQuery, itemKey, canUpdate, item?.latitude, onUpdate])

  const effectiveLocation = locationFromAttr || String(item?.location || '').trim() || detectedAddress || ''

  const discoveredLocations = useMemo(() => {
    if (baseLocations.length > 0) return baseLocations
    if (geocodedCoords) {
      return [
        {
          id: item?.id ?? 'place-primary',
          title: String(entity.title || item?.title || 'Place').trim(),
          coords: geocodedCoords,
          lngLat: [geocodedCoords[1], geocodedCoords[0]],
          address: effectiveLocation,
          url: item?.url || '',
          type: item?.type || item?.kind || 'place',
          isPrimary: true,
        },
      ]
    }
    return []
  }, [baseLocations, geocodedCoords, item, entity.title, effectiveLocation])

  const selectedLocation = useMemo(() => {
    if (discoveredLocations.length === 0) return null
    return discoveredLocations.find((loc) => loc.id === selectedLocationId) || discoveredLocations[0]
  }, [discoveredLocations, selectedLocationId])

  const activeCoords = selectedLocation?.coords || discoveredLocations[0]?.coords || null
  const mapQueryFallback = selectedLocation?.address || effectiveLocation || geocodeQuery
  const mapLink = pickMapLink(item, actions, activeCoords, mapQueryFallback)
  const directionsLink = pickDirectionsLink(actions, activeCoords, mapQueryFallback)

  useEffect(() => {
    if (!mapExpanded) return
    const handleKey = (event) => {
      if (event.key === 'Escape') setMapExpanded(false)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [mapExpanded])

  /* Your status (§8.10.5): Want to go / Planned / Visited — optimistic with rollback. */
  const labels = STATUS_LABELS.place
  const normalized = PROGRESS_ORDER.includes(item?.progress) ? item.progress : 'unstarted'
  const [overrideState, setOverrideState] = useState({ id: item?.id, value: null })
  const [busy, setBusy] = useState(false)
  const override = overrideState.id === item?.id ? overrideState.value : null
  const progress = override || normalized

  const choose = async (next) => {
    if (busy || next === progress || !canUpdate) return
    const previous = progress
    setOverrideState({ id: item?.id, value: next })
    setBusy(true)
    try {
      await onUpdate({ progress: next })
    } catch (error) {
      setOverrideState({ id: item?.id, value: previous })
      toast(`Could not save status: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  /* Your notes (§8.10.8): saved on blur, optimistic with rollback. */
  const savedNotes = String(item?.notes ?? '')
  const [draft, setDraft] = useState(savedNotes)
  const [noteBusy, setNoteBusy] = useState(false)
  useEffect(() => {
    setDraft(String(item?.notes ?? ''))
  }, [item?.id, item?.notes])

  const commitNotes = async () => {
    if (noteBusy || !canUpdate || draft === savedNotes) return
    setNoteBusy(true)
    try {
      await onUpdate({ notes: draft })
    } catch (error) {
      setDraft(savedNotes)
      toast(`Could not save note: ${error.message}`)
    } finally {
      setNoteBusy(false)
    }
  }

  // Info rows (structured attributes + resolved location only, never item.notes)
  const infoRows = INFO_ROWS.map(([name, icon]) => {
    if (name === 'location') {
      return [name, icon, effectiveLocation]
    }
    return [name, icon, attrValue(attributes, name)]
  }).filter((row) => row[2])

  /* Details (§8.10.9): Type + Coordinates, plus matched resources when present. */
  const typeValue = attrValue(attributes, 'type') || kind.label
  const detailsRows = [['Type', typeValue]]
  const coordinatesStr = activeCoords
    ? `${activeCoords[0].toFixed(5)}, ${activeCoords[1].toFixed(5)}`
    : attrValue(attributes, 'coordinates')
  if (coordinatesStr) detailsRows.push(['Coordinates', coordinatesStr])
  if (effectiveLocation && !infoRows.some(([n]) => n === 'location')) {
    detailsRows.push(['Address', effectiveLocation])
  }

  const matchedResources = (Array.isArray(resources) ? resources : []).filter(
    (resource) =>
      PLACE_TYPES.includes(String(resource?.type || '').toLowerCase()) &&
      (resource?.name || resource?.detail || resource?.url),
  )

  const savedFrom = item?.savedFrom
  const savedFromUrl = httpUrl(savedFrom?.url) || httpUrl(item?.url)
  const canReturnToParent = Boolean(savedFrom && onBackToParent)
  const showSavedFrom = Boolean(canReturnToParent || savedFromUrl)
  const savedFromTitle = canReturnToParent
    ? String(savedFrom?.title || 'The post you saved')
    : (hostOf(savedFromUrl) || 'Original source')
  const savedFromSub = canReturnToParent
    ? (hostOf(savedFrom?.url) ? `Back to post · ${hostOf(savedFrom.url)}` : 'Back to saved post')
    : 'Open the original'

  const fullscreenDirectionsUrl = selectedLocation
    ? pickDirectionsLink(
        actions,
        selectedLocation.coords,
        selectedLocation.address || selectedLocation.title,
      )
    : directionsLink

  const modalNode = (
    <AnimatePresence>
      {mapExpanded && discoveredLocations.length > 0 && (
        <motion.div
          key="pl-fullscreen-map-modal"
          className="pl-fullscreen-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Expanded place map"
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.97 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          style={{
            position: 'fixed',
            inset: 0,
            height: '100dvh',
            zIndex: 220,
          }}
        >
          <AmethystMap
            locations={discoveredLocations}
            selectedId={selectedLocation?.id}
            onSelectLocation={(loc) => {
              if (loc?.id != null) setSelectedLocationId(loc.id)
            }}
            initialStyle="liberty"
            showControls={true}
            showRecenter={true}
            showStyleSwitcher={true}
            showPreviewSheet={false}
          />

          <motion.button
            type="button"
            className="amethyst-map-btn pl-fullscreen-close"
            aria-label="Close map"
            title="Close map"
            onClick={() => setMapExpanded(false)}
          >
            <CloseIcon size={18} />
          </motion.button>

          {selectedLocation && (
            <div className="pl-map-card pl-glass pl-fullscreen-card">
              <div className="pl-map-thumb" style={{ background: '#E4EDFC', color: '#0A55C4' }}>
                <ShopIcon size={24} />
              </div>
              <div className="pl-map-body">
                <span className="pl-map-name">{selectedLocation.title}</span>
                <span className="pl-map-sub">
                  {selectedLocation.address ||
                    `${selectedLocation.coords[0].toFixed(4)}, ${selectedLocation.coords[1].toFixed(4)}`}
                  {discoveredLocations.length > 1
                    ? ` · ${discoveredLocations.findIndex((l) => l.id === selectedLocation.id) + 1}/${discoveredLocations.length}`
                    : ''}
                </span>
              </div>
              {fullscreenDirectionsUrl && (
                <motion.button
                  type="button"
                  className="pl-map-dir"
                  whileTap={{ scale: 0.95 }}
                  style={{ background: BLUE, border: 0, cursor: 'pointer' }}
                  onClick={() => handleOpenLink(fullscreenDirectionsUrl)}
                >
                  Directions
                </motion.button>
              )}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )

  return (
    <>
      <motion.div
        className="pl-screen"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: 'easeOut' }}
      >
        <InteractiveMapHero
          locations={discoveredLocations}
          selectedId={selectedLocation?.id}
          onSelectLocation={(loc) => {
            if (loc?.id != null) setSelectedLocationId(loc.id)
          }}
          onExpand={() => setMapExpanded(true)}
          mapLink={mapLink}
          onOpenLink={handleOpenLink}
          placeName={item?.title || 'Untitled place'}
          subtitle={subtitle}
          locationText={effectiveLocation}
        />

        <h1 className="pl-h1">{item?.title || 'Untitled place'}</h1>
        <p className="pl-meta" style={{ color: MUTED }}>
          {kind.label}
          {subtitle ? ` · ${subtitle}` : ''}
        </p>

        {directionsLink && (
          <div className="pl-actions">
            <motion.button
              type="button"
              className="pl-btn pl-btn-blue"
              whileTap={{ scale: 0.97 }}
              onClick={() => handleOpenLink(directionsLink)}
              style={{ background: BLUE }}
            >
              <SendIcon />
              Directions
            </motion.button>
          </div>
        )}

        <section>
          <h2 className="pl-lbl">Your status</h2>
          <div className="pl-status" role="group" aria-label="Your status">
            {PROGRESS_ORDER.map((value) => (
              <motion.button
                key={value}
                type="button"
                className={`pl-st${progress === value ? ' on' : ''}`}
                aria-pressed={progress === value}
                aria-label={statusLabelFor('place', value)}
                disabled={busy || !canUpdate}
                whileTap={{ scale: 0.96 }}
                onClick={() => choose(value)}
              >
                {labels[value]}
              </motion.button>
            ))}
          </div>
        </section>

        {infoRows.length > 0 && (
          <section>
            <h2 className="pl-lbl">Info</h2>
            <div className="pl-grp">
              {infoRows.map(([name, icon, value]) => {
                const Icon = INFO_ICONS[icon]
                const linkUrl = name === 'website' ? httpUrl(value) : ''
                return (
                  <div className="pl-row" key={name}>
                    <span className="pl-ic">
                      <Icon />
                    </span>
                    {linkUrl ? (
                      <motion.button
                        type="button"
                        className="pl-row-val pl-row-btn"
                        onClick={() => handleOpenLink(linkUrl)}
                        style={{ color: DEEP_BLUE }}
                      >
                        {value}
                      </motion.button>
                    ) : (
                      <span className="pl-row-val">{value}</span>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {(entity.synopsis || item?.summary || isEnriching) && (
          <section>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '18px 0 8px' }}>
              <h2 className="pl-lbl" style={{ margin: 0 }}>Synopsis</h2>
              {onReEnrich && (
                <motion.button
                  type="button"
                  onClick={onReEnrich}
                  disabled={isEnriching}
                  style={{
                    height: 38,
                    padding: '0 16px',
                    borderRadius: 19,
                    border: 0,
                    background: isEnriching ? '#D3E3FD' : '#E4EDFC',
                    color: '#0A55C4',
                    fontSize: 14,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: isEnriching ? 'default' : 'pointer',
                    opacity: isEnriching ? 0.8 : 1,
                  }}
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={isEnriching ? 'libi-spin' : ''}
                  >
                    <path d="M20 12a8 8 0 11-2.6-5.9M20 4v5h-5" />
                  </svg>
                  {isEnriching ? 'Enriching…' : 'Re-enrich'}
                </motion.button>
              )}
            </div>
            <div className="pl-card" style={{ boxShadow: CARD_SHADOW }}>
              {isEnriching ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 0 6px' }}>
                  <div className="libi-shimmer" style={{ height: 16, width: '92%', borderRadius: 8 }} />
                  <div className="libi-shimmer" style={{ height: 16, width: '100%', borderRadius: 8 }} />
                  <div className="libi-shimmer" style={{ height: 16, width: '74%', borderRadius: 8 }} />
                </div>
              ) : (
                <p className="pl-synopsis">{String(entity.synopsis || item?.summary || '')}</p>
              )}
            </div>
          </section>
        )}

        {actions.length > 0 && (
          <section>
            <h2 className="pl-lbl">Actions</h2>
            <div className="pl-grp">
              {actions.map((action, index) => (
                <motion.button
                  type="button"
                  className="pl-row pl-row-link pl-row-btn"
                  key={`${action.label || 'open'}-${action.url}-${index}`}
                  onClick={() => handleOpenLink(action.url)}
                >
                  <span className="pl-ic">
                    <GlobeIcon />
                  </span>
                  <span className="pl-row-val" style={{ flex: 1 }}>
                    {action.label || 'Open'}
                  </span>
                  <ArrowUpRightIcon />
                </motion.button>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="pl-lbl">Your notes</h2>
          <div className="pl-note" style={{ boxShadow: CARD_SHADOW }}>
            <motion.textarea
              aria-label="Notes for this place"
              placeholder="Add what you want to try here, like stalls, food or opening times…"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitNotes}
              disabled={noteBusy || !canUpdate}
              style={{ color: INK }}
            />
          </div>
        </section>

        {(detailsRows.length > 0 || matchedResources.length > 0) && (
          <section>
            <h2 className="pl-lbl">Details</h2>
            <div className="pl-grp">
              {detailsRows.map(([label, value]) => (
                <div className="pl-kv" key={label}>
                  <span style={{ color: MUTED }}>{label}</span>
                  <span style={{ fontWeight: 600, color: INK, textAlign: 'right' }}>{value}</span>
                </div>
              ))}
              {matchedResources.map((resource, index) => {
                const Icon = FOOD_TYPES.includes(String(resource?.type || '').toLowerCase()) ? UtensilsIcon : PinIcon
                const href = httpUrl(resource?.url)
                const content = (
                  <>
                    <span className="pl-ic pl-ic-lg">
                      <Icon />
                    </span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      {resource?.name && <span className="pl-res-name">{String(resource.name)}</span>}
                      {resource?.detail && <span className="pl-res-detail">{String(resource.detail)}</span>}
                    </span>
                    {href && <ArrowUpRightIcon />}
                  </>
                )
                return href ? (
                  <motion.button
                    type="button"
                    className="pl-row pl-row-link pl-row-btn"
                    key={`res-${index}`}
                    onClick={() => handleOpenLink(href)}
                  >
                    {content}
                  </motion.button>
                ) : (
                  <div className="pl-row" key={`res-${index}`}>
                    {content}
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {showSavedFrom && (
          <section>
            <h2 className="pl-lbl">Saved from</h2>
            <motion.button
              type="button"
              className="pl-card pl-saved-from-card"
              whileTap={{ scale: 0.985 }}
              style={{ boxShadow: CARD_SHADOW }}
              onClick={() => {
                if (canReturnToParent) {
                  onBackToParent()
                } else if (savedFromUrl) {
                  handleOpenLink(savedFromUrl)
                }
              }}
            >
              <span className="pl-saved-from-ic">
                <LinkIcon size={20} width={2} />
              </span>
              <span className="pl-saved-from-body">
                <span className="pl-saved-from-title">{savedFromTitle}</span>
                <span className="pl-saved-from-sub">{savedFromSub}</span>
              </span>
              <span className="pl-saved-from-arrow">
                <ChevronRightIcon />
              </span>
            </motion.button>
          </section>
        )}
      </motion.div>

      {typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode}
    </>
  )
}
