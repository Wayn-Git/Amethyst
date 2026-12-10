import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  calculateContextBounds,
  isOutsideBounds,
  clampToBounds,
  coordDistance,
} from './geoEngine.js'
import { openUrl } from '../../../../api.js'
import workerCode from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw'
import './map.css'

// Dynamic MapLibre and Leaflet module loaders
let maplibrePromise = null
let workerBlobUrl = null

function getWorkerBlobUrl() {
  if (!workerBlobUrl) {
    const blob = new Blob([workerCode], { type: 'application/javascript' })
    workerBlobUrl = URL.createObjectURL(blob)
  }
  return workerBlobUrl
}

function loadMapLibre() {
  if (!maplibrePromise) {
    maplibrePromise = Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl.css'),
    ]).then(([mod]) => {
      const ml = mod.default ?? mod
      if (typeof ml.setWorkerUrl === 'function') {
        ml.setWorkerUrl(getWorkerBlobUrl())
      }
      return ml
    })
  }
  return maplibrePromise
}

let leafletPromise = null
function loadLeaflet() {
  if (!leafletPromise) {
    leafletPromise = Promise.all([
      import('leaflet'),
      import('leaflet/dist/leaflet.css'),
    ]).then(([mod]) => mod.default ?? mod)
  }
  return leafletPromise
}

export const OPENFREEMAP_STYLES = {
  liberty: {
    id: 'liberty',
    name: 'Liberty',
    url: 'https://tiles.openfreemap.org/styles/liberty',
    tag: 'Detailed',
    icon: MapFoldIcon,
    badgeBg: 'rgba(245, 158, 11, 0.14)',
    badgeColor: '#D97706',
  },
  positron: {
    id: 'positron',
    name: 'Positron',
    url: 'https://tiles.openfreemap.org/styles/positron',
    tag: 'Minimal',
    icon: MinimalLayersIcon,
    badgeBg: 'rgba(100, 116, 139, 0.14)',
    badgeColor: '#475569',
  },
  bright: {
    id: 'bright',
    name: 'Bright',
    url: 'https://tiles.openfreemap.org/styles/bright',
    tag: 'Vibrant',
    icon: SunBrightIcon,
    badgeBg: 'rgba(11, 95, 217, 0.14)',
    badgeColor: '#0B5FD9',
  },
  dark: {
    id: 'dark',
    name: 'Dark',
    url: 'https://tiles.openfreemap.org/styles/dark',
    tag: 'Night',
    icon: MoonDarkIcon,
    badgeBg: 'rgba(30, 41, 59, 0.16)',
    badgeColor: '#1E293B',
  },
}

function LocateIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="2" y1="12" x2="5" y2="12" />
      <line x1="19" y1="12" x2="22" y2="12" />
      <line x1="12" y1="2" x2="12" y2="5" />
      <line x1="12" y1="19" x2="12" y2="22" />
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
    </svg>
  )
}

function LayersIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  )
}

function ArrowUpRightIcon({ size = 14, width = 2.2 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      <line x1="7" y1="17" x2="17" y2="7" />
      <polyline points="7 7 17 7 17 17" />
    </svg>
  )
}

function CheckIcon({ size = 14, width = 2.5 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

function MapFoldIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
      <line x1="9" y1="3" x2="9" y2="18" />
      <line x1="15" y1="6" x2="15" y2="21" />
    </svg>
  )
}

function MinimalLayersIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <line x1="3" y1="9" x2="21" y2="9" />
      <line x1="9" y1="21" x2="9" y2="9" />
    </svg>
  )
}

function SunBrightIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
      <line x1="12" y1="2" x2="12" y2="4" />
      <line x1="12" y1="20" x2="12" y2="22" />
      <line x1="4.93" y1="4.93" x2="6.34" y2="6.34" />
      <line x1="17.66" y1="17.66" x2="19.07" y2="19.07" />
      <line x1="2" y1="12" x2="4" y2="12" />
      <line x1="20" y1="12" x2="22" y2="12" />
      <line x1="4.93" y1="19.07" x2="6.34" y2="17.66" />
      <line x1="17.66" y1="6.34" x2="19.07" y2="4.93" />
    </svg>
  )
}

function MoonDarkIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  )
}

function Maximize2Icon({ size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  )
}

function CompassIcon({ size = 18, bearing = 0 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      style={{ transform: `rotate(${-bearing}deg)`, transition: 'transform 0.1s linear' }}
    >
      <circle cx="12" cy="12" r="10" stroke="#FFFFFF" fill="rgba(0,0,0,0.5)" />
      <polygon points="12 4 15 12 12 10 9 12" fill="#FF3B30" stroke="none" />
      <polygon points="12 20 15 12 12 14 9 12" fill="#E5E5EA" stroke="none" />
    </svg>
  )
}

export default function AmethystMap({
  locations = [],
  selectedId = null,
  onSelectLocation,
  onExpand = null,
  initialStyle = 'liberty',
  showControls = true,
  showRecenter = true,
  showStyleSwitcher = true,
  showPreviewSheet = true,
  externalLink = null,
  className = '',
  style = {},
}) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markersRef = useRef([])
  const styleControlRef = useRef(null)
  const [activeStyle, setActiveStyle] = useState(initialStyle)
  const [styleMenuOpen, setStyleMenuOpen] = useState(false)
  const [needsRecenter, setNeedsRecenter] = useState(false)
  const [activePreview, setActivePreview] = useState(null)
  const [bearing, setBearing] = useState(0)

  // Close style switcher menu on outside pointerdown
  useEffect(() => {
    if (!styleMenuOpen) return
    const handleOutsideClick = (e) => {
      if (styleControlRef.current && !styleControlRef.current.contains(e.target)) {
        setStyleMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleOutsideClick)
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
    }
  }, [styleMenuOpen])

  // Normalize locations input
  const normalizedLocations = useMemo(() => {
    const arr = Array.isArray(locations) ? locations : locations ? [locations] : []
    return arr
      .map((item, idx) => {
        if (!item) return null
        const coords = Array.isArray(item.coords)
          ? item.coords
          : item.latitude != null && item.longitude != null
          ? [parseFloat(item.latitude), parseFloat(item.longitude)]
          : item.lat != null && item.lng != null
          ? [parseFloat(item.lat), parseFloat(item.lng)]
          : null
        if (!coords || isNaN(coords[0]) || isNaN(coords[1])) return null
        return {
          id: item.id ?? `loc-${idx}`,
          title: item.title || 'Saved Location',
          address: item.address || item.location || '',
          coords,
          lngLat: [coords[1], coords[0]],
          raw: item,
        }
      })
      .filter(Boolean)
  }, [locations])

  // Calculate dynamic geographic context & bounds
  const geoContext = useMemo(() => {
    return calculateContextBounds(normalizedLocations)
  }, [normalizedLocations])

  // Update preview & marker selection state when selectedId changes externally
  useEffect(() => {
    if (selectedId && normalizedLocations.length > 1) {
      const match = normalizedLocations.find((l) => l.id === selectedId)
      if (match) setActivePreview(match)
    }
    markersRef.current.forEach(({ marker, id }) => {
      const el = marker?.getElement?.()
      if (!el) return
      el.classList.toggle('selected', selectedId === id)
    })
  }, [selectedId, normalizedLocations])

  // Recenter handler
  const handleRecenter = useCallback(() => {
    const map = mapRef.current
    if (!map) return

    if (geoContext.type === 'multiple' && geoContext.bounds) {
      map.fitBounds(geoContext.bounds, {
        padding: 56,
        duration: 750,
        bearing: 0,
        pitch: 0,
      })
    } else {
      map.flyTo({
        center: geoContext.center,
        zoom: geoContext.initialZoom,
        bearing: 0,
        pitch: 0,
        duration: 750,
      })
    }
    setNeedsRecenter(false)
  }, [geoContext])

  // Switch style preserving camera
  const handleSelectStyle = useCallback((styleKey) => {
    const map = mapRef.current
    const target = OPENFREEMAP_STYLES[styleKey]
    if (!target || !map || typeof map.setStyle !== 'function') return
    setActiveStyle(styleKey)
    setStyleMenuOpen(false)
    map.setStyle(target.url)
  }, [])

  // Initialize MapLibre GL
  useEffect(() => {
    let active = true
    const el = containerRef.current
    if (!el) return

    const styleUrl = OPENFREEMAP_STYLES[activeStyle]?.url || OPENFREEMAP_STYLES.liberty.url

    loadMapLibre()
      .then((maplibregl) => {
        if (!active || !el) return

        if (mapRef.current) {
          try { mapRef.current.remove() } catch {}
          mapRef.current = null
        }

        try {
          const map = new maplibregl.Map({
            container: el,
            style: styleUrl,
            center: geoContext.center,
            zoom: geoContext.initialZoom,
            minZoom: geoContext.minZoom,
            maxZoom: geoContext.maxZoom,
            attributionControl: false,
          })

          mapRef.current = map

          // Fit bounds if multiple locations
          if (geoContext.type === 'multiple' && geoContext.bounds) {
            map.fitBounds(geoContext.bounds, { padding: 48, duration: 0 })
          }

          // Populate markers
          markersRef.current.forEach(({ marker }) => marker.remove())
          markersRef.current = []

          normalizedLocations.forEach((loc) => {
            const isSelected = selectedId === loc.id
            const markerDiv = document.createElement('div')
            markerDiv.className = `amethyst-map-marker ${isSelected ? 'selected' : ''}`
            markerDiv.innerHTML = `
              <div class="amethyst-marker-pin">
                <svg class="amethyst-marker-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 9l1.2-5h13.6L20 9"/>
                  <path d="M4 9h16v2a3 3 0 0 1-6 0 3 3 0 0 1-5.9 0A3 3 0 0 1 4 11V9z"/>
                  <path d="M5 13.5V20h14v-6.5"/>
                  <path d="M10 20v-4.5h4V20"/>
                </svg>
              </div>
            `

            markerDiv.addEventListener('click', (e) => {
              e.stopPropagation()
              setActivePreview(loc)
              if (onSelectLocation) onSelectLocation(loc.raw)
              map.flyTo({ center: loc.lngLat, duration: 500 })
            })

            const marker = new maplibregl.Marker({ element: markerDiv, anchor: 'bottom' })
              .setLngLat(loc.lngLat)
              .addTo(map)

            markersRef.current.push({ marker, id: loc.id })
          })

          // Event: Camera movement & soft geographic resistance
          map.on('move', () => {
            if (!active) return
            const c = map.getCenter()
            const dist = coordDistance(c, geoContext.center)
            const zoomDelta = Math.abs(map.getZoom() - geoContext.initialZoom)
            setBearing(map.getBearing())

            // Recenter button trigger threshold
            const threshold = geoContext.type === 'multiple' ? 0.08 : 0.03
            setNeedsRecenter(dist > threshold || zoomDelta > 1.2)

            // Dynamic boundary overscroll dampening
            if (geoContext.rubberbandBounds && isOutsideBounds(c, geoContext.rubberbandBounds)) {
              // Hard boundary cap at overscroll limit to prevent wandering off
              const clamped = clampToBounds(c, geoContext.rubberbandBounds)
              map.setCenter(clamped)
            }
          })

          // Event: Drag end rubberband bounce-back
          const handleRelease = () => {
            if (!active) return
            const c = map.getCenter()
            if (geoContext.allowedBounds && isOutsideBounds(c, geoContext.allowedBounds)) {
              const snapTarget = clampToBounds(c, geoContext.allowedBounds)
              map.easeTo({
                center: snapTarget,
                duration: 650,
                easing: (t) => 1 - Math.pow(1 - t, 3), // Smooth cubic ease-out
              })
            }
          }

          map.on('dragend', handleRelease)
          map.on('touchcancel', handleRelease)

          // Click on map deselects preview
          map.on('click', () => {
            if (active) setActivePreview(null)
          })

          // Container resize
          const ro = new ResizeObserver(() => {
            if (active && mapRef.current) {
              mapRef.current.resize()
            }
          })
          ro.observe(el)

          setTimeout(() => {
            if (active && mapRef.current) mapRef.current.resize()
          }, 250)
        } catch (err) {
          console.warn('[AmethystMap] MapLibre init failed, falling back to Leaflet:', err)
          initLeafletFallback(el, active)
        }
      })
      .catch((err) => {
        console.warn('[AmethystMap] MapLibre load failed, falling back to Leaflet:', err)
        initLeafletFallback(el, active)
      })

    function initLeafletFallback(container, isAlive) {
      loadLeaflet().then((L) => {
        if (!isAlive || !container) return
        if (container._leaflet_id) delete container._leaflet_id
        try {
          const lmap = L.map(container, {
            center: [geoContext.center[1], geoContext.center[0]],
            zoom: geoContext.initialZoom,
            zoomControl: false,
            attributionControl: false,
          })
          mapRef.current = lmap
          L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
            maxZoom: 19,
            subdomains: 'abcd',
          }).addTo(lmap)

          normalizedLocations.forEach((loc) => {
            const icon = L.divIcon({
              className: 'amethyst-marker-pin',
              html: `<div style="width:36px;height:36px;background:#0B5FD9;border:2.5px solid #FFFFFF;border-radius:18px 18px 18px 4px;transform:rotate(-45deg);display:flex;align-items:center;justify-content:center;box-shadow:0 6px 16px rgba(11,95,217,0.45);"><svg style="transform:rotate(45deg);width:18px;height:18px;color:#fff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 9l1.2-5h13.6L20 9"/><path d="M4 9h16v2a3 3 0 0 1-6 0 3 3 0 0 1-5.9 0A3 3 0 0 1 4 11V9z"/><path d="M5 13.5V20h14v-6.5"/><path d="M10 20v-4.5h4V20"/></svg></div>`,
              iconSize: [0, 0],
            })
            L.marker(loc.coords, { icon })
              .addTo(lmap)
              .on('click', () => {
                setActivePreview(loc)
                if (onSelectLocation) onSelectLocation(loc.raw)
              })
          })
        } catch {}
      })
    }

    return () => {
      active = false
      if (mapRef.current) {
        try { mapRef.current.remove() } catch {}
        mapRef.current = null
      }
    }
  }, [geoContext, activeStyle])

  return (
    <div className={`amethyst-map-wrapper ${className}`} style={style}>
      <div ref={containerRef} className="amethyst-map-container" />

      {/* Top Left: Expand Control */}
      {showControls && typeof onExpand === 'function' && (
        <motion.button
          type="button"
          className="amethyst-map-btn amethyst-map-expand-btn"
          title="Expand map"
          aria-label="Expand map"
          onClick={(e) => {
            e.stopPropagation()
            onExpand()
          }}
        >
          <Maximize2Icon size={17} />
        </motion.button>
      )}

      {/* Top Right: Style Switcher Control */}
      {showControls && showStyleSwitcher && (
        <div ref={styleControlRef} className="amethyst-map-style-control">
          <motion.button
            type="button"
            className={`amethyst-map-btn ${styleMenuOpen ? 'active' : ''}`}
            title="Change map style"
            aria-label="Change map style"
            onClick={(e) => {
              e.stopPropagation()
              setStyleMenuOpen((prev) => !prev)
            }}
          >
            <LayersIcon size={18} />
          </motion.button>

          {/* Style Switcher Dropdown Menu */}
          <AnimatePresence>
            {styleMenuOpen && (
              <motion.div
                className="amethyst-style-menu"
                initial={{ opacity: 0, scale: 0.92, y: -6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: -6 }}
                transition={{ duration: 0.16 }}
              >
                {Object.values(OPENFREEMAP_STYLES).map((s) => {
                  const isSelected = activeStyle === s.id
                  const IconComp = s.icon
                  return (
                    <motion.button
                      key={s.id}
                      type="button"
                      className={`amethyst-style-option ${isSelected ? 'selected' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleSelectStyle(s.id)
                      }}
                    >
                      <div
                        className="amethyst-style-icon-badge"
                        style={{
                          background: s.badgeBg,
                          color: s.badgeColor,
                        }}
                      >
                        <IconComp size={15} />
                      </div>
                      <div className="amethyst-style-text">
                        <span className="amethyst-style-name">{s.name}</span>
                        <span className="amethyst-style-tag">{s.tag}</span>
                      </div>
                      {isSelected && (
                        <div className="amethyst-style-check">
                          <CheckIcon size={14} width={2.4} />
                        </div>
                      )}
                    </motion.button>
                  )
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Bottom Left Controls: Recenter Button + External Link (e.g. Open in Maps) */}
      <div className="amethyst-map-bottom-left">
        <AnimatePresence>
          {showControls && showRecenter && needsRecenter && (
            <motion.button
              key="recenter-btn"
              type="button"
              className="amethyst-map-btn amethyst-map-recenter-btn"
              title="Return to destination"
              aria-label="Return to destination"
              onClick={handleRecenter}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ duration: 0.18 }}
              whileTap={{ scale: 0.92 }}
            >
              <LocateIcon size={18} />
            </motion.button>
          )}
        </AnimatePresence>

        {externalLink?.url && (
          <motion.button
            type="button"
            className="amethyst-map-pill-btn"
            whileTap={{ scale: 0.95 }}
            onClick={(e) => {
              e.stopPropagation()
              if (typeof externalLink.onClick === 'function') {
                externalLink.onClick(externalLink.url)
              } else {
                openUrl(externalLink.url)
              }
            }}
          >
            <span>{externalLink.label || 'Open in Maps'}</span>
            <ArrowUpRightIcon size={14} width={2.2} />
          </motion.button>
        )}
      </div>

      {/* Compass indicator when rotated */}
      {Math.abs(bearing) > 2 && (
        <div className={`amethyst-map-compass${onExpand ? ' with-expand' : ''}`}>
          <CompassIcon bearing={bearing} />
        </div>
      )}

      {/* Location Preview Card (collections / multi-location) */}
      <AnimatePresence>
        {showPreviewSheet && activePreview && normalizedLocations.length > 1 && (
          <motion.div
            className="amethyst-map-preview-sheet"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.22 }}
          >
            <div className="amethyst-map-preview-text">
              <div className="amethyst-map-preview-title">{activePreview.title}</div>
              {activePreview.address && (
                <div className="amethyst-map-preview-address">{activePreview.address}</div>
              )}
            </div>
            {onSelectLocation && (
              <motion.button
                type="button"
                className="amethyst-map-preview-action"
                onClick={() => onSelectLocation(activePreview.raw)}
              >
                Open
              </motion.button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

