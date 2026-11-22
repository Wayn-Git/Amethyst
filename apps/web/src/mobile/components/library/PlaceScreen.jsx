/* Place detail screen — library revamp §8.10 (docs/agent-context/sections/library-revamp-design.md).
   Renders live item data only: sections without data are hidden. */

import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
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
import { useItemThumbnail } from '../../thumbnailLoader.jsx'
import AmethystMap from './map/AmethystMap.jsx'
import './place.css'

const httpUrl = (value) => {
  const text = String(value || '')
  return /^https?:\/\//i.test(text) ? text : ''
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

function attrValue(attributes, name) {
  const found = Object.entries(attributes || {}).find(([key]) => key.toLowerCase() === name)
  return found ? String(found[1] ?? '').trim() : ''
}

function parseCoordsFromUrl(url) {
  if (!url) return null
  const atMatch = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (atMatch) return [parseFloat(atMatch[1]), parseFloat(atMatch[2])]
  const dMatch = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
  if (dMatch) return [parseFloat(dMatch[1]), parseFloat(dMatch[2])]
  const qMatch = url.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/)
  if (qMatch) return [parseFloat(qMatch[1]), parseFloat(qMatch[2])]
  return null
}

function parseStoredCoords(item, attributes) {
  if (item?.latitude && item?.longitude) {
    const lat = parseFloat(item.latitude)
    const lng = parseFloat(item.longitude)
    if (!isNaN(lat) && !isNaN(lng)) return [lat, lng]
  }
  if (item?.lat && item?.lng) {
    const lat = parseFloat(item.lat)
    const lng = parseFloat(item.lng)
    if (!isNaN(lat) && !isNaN(lng)) return [lat, lng]
  }
  const raw = attrValue(attributes, 'coordinates')
  if (raw) {
    const parts = raw.split(/[,/]/).map((s) => parseFloat(s.trim()))
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return [parts[0], parts[1]]
    }
  }
  const fromUrl = parseCoordsFromUrl(item?.url)
  if (fromUrl) return fromUrl
  return null
}

function pickDirectionsLink(item, actions, coords) {
  const mapAction = (actions || []).find((action) => /direction|route/i.test(`${action?.label || ''} ${action?.url || ''}`))
  if (httpUrl(mapAction?.url)) return mapAction.url
  if (coords) {
    return `https://www.google.com/maps/dir/?api=1&destination=${coords[0]},${coords[1]}`
  }
  const query = [item?.title, item?.notes, item?.text].filter(Boolean).join(', ')
  if (query.trim()) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query.trim())}`
  }
  return ''
}

function pickMapLink(item, actions, coords) {
  const mapAction = (actions || []).find((action) => /map/i.test(`${action?.label || ''} ${action?.url || ''}`))
  if (httpUrl(mapAction?.url)) return mapAction.url
  if (httpUrl(item?.url) && /maps|goo\.gl|openstreetmap|waze/i.test(item.url)) return item.url
  if (coords) {
    return `https://www.google.com/maps/search/?api=1&query=${coords[0]},${coords[1]}`
  }
  const query = [item?.title, item?.notes, item?.text].filter(Boolean).join(', ')
  if (query.trim()) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query.trim())}`
  }
  return httpUrl(item?.url) || ''
}

function InteractiveMapHero({ coords, placeName, mapLink, item }) {
  const locations = useMemo(() => {
    if (!coords) return []
    return [
      {
        id: item?.id || 'place-1',
        title: placeName,
        coords,
      },
    ]
  }, [coords, placeName, item?.id])

  return (
    <div className="pl-hero" style={{ position: 'relative', overflow: 'hidden' }}>
      <AmethystMap
        locations={locations}
        initialStyle="liberty"
        showControls={true}
        showRecenter={true}
        showStyleSwitcher={true}
        externalLink={mapLink ? { url: mapLink, label: 'Open in Maps' } : null}
      />
    </div>
  )
}

export default function PlaceScreen({ item, resources = [], isEnriching = false, onUpdate, onReEnrich, showToast }) {
  const toast = showToast || (() => {})
  let entity = item?.entity
  if (typeof entity === 'string') {
    try { entity = JSON.parse(entity) } catch { entity = {} }
  }
  if (!entity || typeof entity !== 'object') entity = {}

  const attributes = {
    ...(entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}),
    ...Object.fromEntries(
      Object.entries(entity).filter(([k]) => !['attributes', 'actions', 'subtitle', 'title'].includes(k))
    ),
  }
  const actions = (Array.isArray(entity.actions) ? entity.actions : []).filter((action) => httpUrl(action?.url))
  const kind = KIND_META[canonicalKind(item?.type || 'place')] || KIND_META.place
  const subtitle = String(entity.subtitle || '').trim()
  const canUpdate = Boolean(onUpdate && item?.id != null)

  // Parse or detect coordinates & location
  const initialCoords = useMemo(() => parseStoredCoords(item, attributes), [item, attributes])
  const [coords, setCoords] = useState(initialCoords)
  const [detectedAddress, setDetectedAddress] = useState('')

  // Geocoding effect if no coordinates yet
  useEffect(() => {
    if (coords) return
    const query = [item?.title, item?.notes, item?.text].filter(Boolean).join(' ')
    if (!query.trim() || query.length < 3) return

    let active = true
    const timer = setTimeout(() => {
      fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`, {
        headers: { 'Accept-Language': 'en' },
      })
        .then((res) => res.json())
        .then((data) => {
          if (!active || !Array.isArray(data) || !data.length) return
          const lat = parseFloat(data[0].lat)
          const lon = parseFloat(data[0].lon)
          if (!isNaN(lat) && !isNaN(lon)) {
            const newCoords = [lat, lon]
            setCoords(newCoords)
            if (data[0].display_name) {
              setDetectedAddress(data[0].display_name)
            }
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
  }, [coords, item?.title, item?.notes, item?.text, canUpdate, onUpdate])

  const mapLink = pickMapLink(item, actions, coords)
  const directionsLink = pickDirectionsLink(item, actions, coords)

  /* Your status (§8.10.5): Want to go / Planned / Visited — optimistic with rollback. */
  const labels = STATUS_LABELS.place
  const normalized = PROGRESS_ORDER.includes(item?.progress) ? item.progress : 'unstarted'
  const [override, setOverride] = useState(null)
  const [busy, setBusy] = useState(false)
  const progress = override || normalized

  const choose = async (next) => {
    if (busy || next === progress || !canUpdate) return
    const previous = progress
    setOverride(next)
    setBusy(true)
    try {
      await onUpdate({ progress: next })
    } catch (error) {
      setOverride(previous)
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
  }, [item?.id])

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

  // Info rows
  const locationFromAttr = attrValue(attributes, 'location') || attrValue(attributes, 'address')
  const effectiveLocation = locationFromAttr || detectedAddress || (typeof item?.notes === 'string' && item.notes.length < 90 && !item.notes.includes('\n') ? item.notes : '')

  const infoRows = INFO_ROWS.map(([name, icon]) => {
    if (name === 'location') {
      return [name, icon, effectiveLocation]
    }
    return [name, icon, attrValue(attributes, name)]
  }).filter((row) => row[2])

  /* Details (§8.10.9): Type + Coordinates, plus matched resources when present. */
  const typeValue = attrValue(attributes, 'type') || kind.label
  const detailsRows = [['Type', typeValue]]
  const coordinatesStr = coords ? `${coords[0].toFixed(5)}, ${coords[1].toFixed(5)}` : attrValue(attributes, 'coordinates')
  if (coordinatesStr) detailsRows.push(['Coordinates', coordinatesStr])
  if (effectiveLocation && !infoRows.some(([n]) => n === 'location')) {
    detailsRows.push(['Address', effectiveLocation])
  }

  const matchedResources = (Array.isArray(resources) ? resources : []).filter(
    (resource) =>
      PLACE_TYPES.includes(String(resource?.type || '').toLowerCase()) &&
      (resource?.name || resource?.detail || resource?.url),
  )

  return (
    <motion.div
      className="pl-screen"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
    >
      <InteractiveMapHero
        coords={coords}
        placeName={item?.title || 'Place'}
        mapLink={mapLink}
        item={item}
      />

      <h1 className="pl-h1">{item?.title || 'Untitled place'}</h1>
      <p className="pl-meta" style={{ color: MUTED }}>
        {kind.label}
        {subtitle ? ` · ${subtitle}` : ''}
      </p>

      {directionsLink && (
        <div className="pl-actions">
          <motion.a
            className="pl-btn pl-btn-blue"
            href={directionsLink}
            target="_blank"
            rel="noreferrer"
            whileTap={{ scale: 0.97 }}
            style={{ background: BLUE, textDecoration: 'none' }}
          >
            <SendIcon />
            Directions
          </motion.a>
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
              const isLink = name === 'website' && /^https?:\/\//i.test(value)
              return (
                <div className="pl-row" key={name}>
                  <span className="pl-ic">
                    <Icon />
                  </span>
                  {isLink ? (
                    <a className="pl-row-val" href={value} target="_blank" rel="noreferrer" style={{ color: DEEP_BLUE }}>
                      {value}
                    </a>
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
              <button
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
              </button>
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
              <a
                className="pl-row pl-row-link"
                key={`${action.label || 'open'}-${action.url}-${index}`}
                href={action.url}
                target="_blank"
                rel="noreferrer"
              >
                <span className="pl-ic">
                  <GlobeIcon />
                </span>
                <span className="pl-row-val" style={{ flex: 1 }}>
                  {action.label || 'Open'}
                </span>
                <ArrowUpRightIcon />
              </a>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="pl-lbl">Your notes</h2>
        <div className="pl-note" style={{ boxShadow: CARD_SHADOW }}>
          <textarea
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
                <a className="pl-row pl-row-link" key={`res-${index}`} href={href} target="_blank" rel="noreferrer">
                  {content}
                </a>
              ) : (
                <div className="pl-row" key={`res-${index}`}>
                  {content}
                </div>
              )
            })}
          </div>
        </section>
      )}
    </motion.div>
  )
}
