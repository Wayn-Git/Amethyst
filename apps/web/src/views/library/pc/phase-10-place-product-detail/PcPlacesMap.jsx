import { useEffect, useMemo, useState } from 'react'
import AmethystMap from '../../../../mobile/components/library/map/AmethystMap.jsx'
import { api } from '../../../../api.js'
import {
  PLACE_STATUS_LABELS,
  extractAttributes,
  parseEntity,
  parseStoredCoords,
  pickDirectionsLink,
} from './placeHelpers.js'
import '../pc-shared.css'
import './phase-10.css'

const svgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}

export default function PcPlacesMap({
  places,
  onSelectPlace,
  onBack,
}) {
  const [fetchedPlaces, setFetchedPlaces] = useState([])
  const [query, setQuery] = useState('')
  const [filterKey, setFilterKey] = useState('all')
  const [activeId, setActiveId] = useState(null)

  useEffect(() => {
    if (Array.isArray(places)) return undefined
    let cancelled = false
    api
      .library?.({ kind: 'place', limit: 200 })
      .then((res) => {
        if (cancelled) return
        const list = Array.isArray(res) ? res : res?.items || []
        setFetchedPlaces(list)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [places])

  const sourceList = Array.isArray(places) ? places : fetchedPlaces

  const normalized = useMemo(() => {
    return (Array.isArray(sourceList) ? sourceList : [])
      .filter((p) => p && (p.title || p.entity))
      .map((p) => {
        const entity = parseEntity(p.entity)
        const attrs = extractAttributes(entity)
        const coords = parseStoredCoords(p, attrs)
        const category = String(attrs.type || attrs.cuisine || p.type || 'Place').trim()
        const statusLabel = PLACE_STATUS_LABELS[p.progress] || ''
        return {
          raw: p,
          id: p.id,
          title: p.title || 'Saved place',
          category,
          status: p.progress || 'unstarted',
          statusLabel,
          coords,
          directionsLink: pickDirectionsLink(p, entity.actions, coords),
          thumbUrl: p.thumbnail_url || (p.id ? api.thumbnailUrl(p.id) : null),
        }
      })
  }, [sourceList])

  const filterOptions = useMemo(() => {
    const opts = [{ key: 'all', label: 'All places' }]
    const seen = new Set(['all'])
    for (const p of normalized) {
      const catKey = `cat:${p.category.toLowerCase()}`
      if (p.category && p.category.toLowerCase() !== 'place' && !seen.has(catKey)) {
        seen.add(catKey)
        opts.push({ key: catKey, label: p.category })
      }
    }
    for (const p of normalized) {
      const stKey = `status:${p.status}`
      if (p.statusLabel && !seen.has(stKey)) {
        seen.add(stKey)
        opts.push({ key: stKey, label: p.statusLabel })
      }
    }
    return opts
  }, [normalized])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return normalized.filter((p) => {
      if (filterKey.startsWith('status:') && p.status !== filterKey.slice(7)) return false
      if (filterKey.startsWith('cat:') && p.category.toLowerCase() !== filterKey.slice(4)) return false
      if (needle) {
        const hay = `${p.title} ${p.category} ${p.statusLabel}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [normalized, filterKey, query])

  const active = filtered.find((p) => p.id === activeId) || filtered[0] || null

  const mapLocations = useMemo(
    () =>
      filtered
        .filter((p) => Array.isArray(p.coords) && p.coords.length === 2)
        .map((p) => ({
          id: p.id,
          title: p.title,
          coords: p.coords,
          selected: active?.id === p.id,
        })),
    [filtered, active?.id],
  )

  return (
    <div className="pc-lib-root">
      <div className="pc-lib-container">
        {onBack && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 36, marginBottom: 18 }}>
            <button
              type="button"
              aria-label="Back"
              className="pc-lib-btn pc-lib-btn--icon"
              style={{ width: 32, height: 32 }}
              onClick={onBack}
            >
              <svg width="16" height="16" {...svgProps}>
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
            <span style={{ fontSize: 13, color: 'var(--mute)', fontWeight: 500 }}>
              Library / Places Map
            </span>
          </div>
        )}

        <div className="pc10-map-shell">
          <div className="pc10-map-canvas">
            {mapLocations.length > 0 ? (
              <AmethystMap
                locations={mapLocations}
                initialStyle="liberty"
                showControls={true}
                showRecenter={true}
                showStyleSwitcher={true}
                onSelectLocation={(loc) => {
                  if (loc?.id != null) setActiveId(loc.id)
                }}
              />
            ) : (
              <div className="pc10-hero-map-empty">
                <svg width="32" height="32" {...svgProps} strokeWidth={1.6}>
                  <path d="M12 21s-7-6-7-11a7 7 0 0114 0c0 5-7 11-7 11z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
                <span>
                  {normalized.length
                    ? 'No saved places with coordinates match your filters'
                    : 'No saved places yet'}
                </span>
              </div>
            )}
          </div>

          <aside className="pc-lib-glass pc10-map-sidebar">
            <label className="pc10-map-search">
              <svg width="14" height="14" {...svgProps}>
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search saved places"
                aria-label="Search saved places"
              />
            </label>

            <div className="pc10-map-filters" role="group" aria-label="Place filters">
              {filterOptions.map((opt) => {
                const isActive = filterKey === opt.key
                return (
                  <button
                    key={opt.key}
                    type="button"
                    className={`pc10-map-filter-chip${isActive ? ' is-active' : ''}`}
                    aria-pressed={isActive}
                    onClick={() => setFilterKey(opt.key)}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>

            <div className="pc10-map-list">
              {filtered.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--mute)', padding: '12px 4px' }}>
                  {normalized.length ? 'No places match your filter.' : 'No saved places yet.'}
                </div>
              ) : (
                filtered.map((place) => {
                  const isActive = active?.id === place.id
                  return (
                    <button
                      key={place.id ?? place.title}
                      type="button"
                      className={`pc10-map-row${isActive ? ' is-active' : ''}`}
                      onClick={() => setActiveId(place.id)}
                    >
                      <span className="pc10-map-row-thumb">
                        {place.thumbUrl ? (
                          <img
                            src={place.thumbUrl}
                            alt=""
                            onError={(e) => {
                              e.currentTarget.style.display = 'none'
                            }}
                          />
                        ) : (
                          <svg width="18" height="18" {...svgProps} strokeWidth={1.5}>
                            <path d="M12 21s-7-6-7-11a7 7 0 0114 0c0 5-7 11-7 11z" />
                            <circle cx="12" cy="10" r="2.5" />
                          </svg>
                        )}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <div className="pc-lib-clamp1" style={{ fontSize: 13.5, fontWeight: 700 }}>
                          {place.title}
                        </div>
                        <div className="pc-lib-clamp1" style={{ fontSize: 12, color: 'var(--mute)' }}>
                          {[place.category, place.statusLabel].filter(Boolean).join(' · ')}
                        </div>
                      </span>
                    </button>
                  )
                })
              )}
            </div>

            {active && (
              <div className="pc10-map-active-card">
                <div
                  className="pc-lib-clamp1"
                  style={{ fontSize: 15, fontWeight: 700, cursor: onSelectPlace ? 'pointer' : 'default' }}
                  onClick={() => onSelectPlace?.(active.raw)}
                >
                  {active.title}
                </div>
                <div style={{ fontSize: 12, color: 'var(--mute)', margin: '2px 0 12px' }}>
                  {[active.category, active.statusLabel].filter(Boolean).join(' · ')}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {active.directionsLink && (
                    <a
                      className="pc-lib-btn pc-lib-btn--primary"
                      style={{ flex: 1, height: 36, textDecoration: 'none' }}
                      href={active.directionsLink}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <svg width="15" height="15" {...svgProps}>
                        <path d="M12 21s-7-6-7-11a7 7 0 0114 0c0 5-7 11-7 11z" />
                        <circle cx="12" cy="10" r="2.5" />
                      </svg>
                      Directions
                    </a>
                  )}
                  {onSelectPlace && (
                    <button
                      type="button"
                      className="pc-lib-btn"
                      style={{ height: 36 }}
                      onClick={() => onSelectPlace(active.raw)}
                    >
                      Open
                    </button>
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}
