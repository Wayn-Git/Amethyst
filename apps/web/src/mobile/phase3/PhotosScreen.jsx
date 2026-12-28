import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Folder, Image as ImageIcon, LayoutGrid, Loader2, Play, WifiOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { isNativePhone } from '../../lib/phone/native.js'
import { triggerHaptic } from '../motionTokens.js'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { PermissionGateCard, Phase3SkyShell } from './Phase3Chrome.jsx'
import PhotoPreviewSheet from './PhotoPreviewSheet.jsx'
import {
  DEFAULT_PHOTO_GRID_COLS,
  PHOTOS_PAGE_SIZE,
  buildFolderChips,
  clampGridDensity,
  computeNextGridDensity,
  cycleGridDensity,
  folderMatches,
  loadPhotosPage,
  mergePhotoPages,
  normalizePhotoItem,
  sortAndGroupPhotosByDate,
  createThumbnailLoader,
} from './photosBridge.js'

const DENSITY_STORAGE_KEY = 'amethyst.mobile.photos.density.v1'

function loadSavedGridDensity() {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_PHOTO_GRID_COLS
    const raw = localStorage.getItem(DENSITY_STORAGE_KEY)
    return raw ? clampGridDensity(raw) : DEFAULT_PHOTO_GRID_COLS
  } catch {
    return DEFAULT_PHOTO_GRID_COLS
  }
}

function saveGridDensity(cols) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DENSITY_STORAGE_KEY, String(cols))
    }
  } catch {
    // Ignore storage quota errors
  }
}

function touchDistance(t1, t2) {
  return Math.hypot((t1?.clientX || 0) - (t2?.clientX || 0), (t1?.clientY || 0) - (t2?.clientY || 0))
}

const PhotoTile = memo(function PhotoTile({
  item,
  selected,
  selectionMode,
  thumbMaxPx,
  registerTileObserver,
  requestThumbnail,
  getCachedThumbnail,
  onTilePointerDown,
  onTilePointerMove,
  onTilePointerUp,
  onTilePointerCancel,
  onTileClick,
}) {
  const tileRef = useRef(null)
  const thumbKey = `${item.nativeId || ''}:${thumbMaxPx}`
  const cachedThumb = item.nativeId && getCachedThumbnail ? getCachedThumbnail(item.nativeId, thumbMaxPx) : ''
  const [loadedThumb, setLoadedThumb] = useState({ key: '', url: '' })

  useEffect(() => {
    if (item.thumbUrl || cachedThumb) return undefined
    if (!item.nativeId || !requestThumbnail) return undefined
    const el = tileRef.current
    if (!el || !registerTileObserver) return undefined
    let active = true
    const unregister = registerTileObserver(el, () => {
      if (!active) return
      requestThumbnail(item.nativeId, thumbMaxPx).then((url) => {
        if (active && url) setLoadedThumb({ key: thumbKey, url })
      })
    })
    return () => {
      active = false
      unregister?.()
    }
  }, [item.thumbUrl, cachedThumb, item.nativeId, thumbMaxPx, thumbKey, registerTileObserver, requestThumbnail])

  const displayThumb = item.thumbUrl || cachedThumb || (loadedThumb.key === thumbKey ? loadedThumb.url : '')
  const showIndicator = selectionMode || selected

  return (
    <AppButton
      ref={tileRef}
      variant="plain"
      role="gridcell"
      aria-selected={selected}
      aria-label={`${item.fileName}, ${item.dateLabel || item.dateGroup || 'Photo'}, ${item.type}${selected ? ', selected' : ''}`}
      className={`m3-photo-tile${selected ? ' is-selected' : ''}`}
      style={{ background: item.bg }}
      onPointerDown={(e) => onTilePointerDown(item, e)}
      onPointerMove={onTilePointerMove}
      onPointerUp={onTilePointerUp}
      onPointerCancel={onTilePointerCancel}
      onClick={() => onTileClick(item)}
    >
      {displayThumb && (
        <img
          src={displayThumb}
          alt={item.fileName || 'Photo'}
          loading="lazy"
          decoding="async"
          className="m3-photo-img"
        />
      )}
      {showIndicator && (
        <span
          className={`m3-photo-check${selected ? ' is-checked' : ' is-unselected'}`}
          aria-hidden="true"
        >
          {selected && <Check size={13} strokeWidth={2.6} />}
        </span>
      )}
      {item.type === 'video' && (
        <span className="m3-photo-video-badge" aria-hidden="true">
          <Play size={10} strokeWidth={2.2} fill="#FFFFFF" />
          <span>{item.durationLabel}</span>
        </span>
      )}
    </AppButton>
  )
})

export default function PhotosScreen({
  pcName = 'cavelinux',
  pcConnected,
  photos = [],
  photosAccess = 'allowed',
  stripPhotoLocation = true,
  onBack,
  onChangeStripLocation,
  onRequestPhotoPermission,
  onOpenPhotoSettings,
  onRefreshPhotos,
  onSendSelectedPhotos,
  onOpenDisconnected,
  onToast,
}) {
  const nativeMode = isNativePhone()
  const [filter, setFilter] = useState('all')
  const [selectedIds, setSelectedIds] = useState([])
  const [selectionMode, setSelectionMode] = useState(false)
  const [sendSheetOpen, setSendSheetOpen] = useState(false)
  const [previewItemId, setPreviewItemId] = useState(null)
  const [gridCols, setGridCols] = useState(() => loadSavedGridDensity())
  const [densityChanging, setDensityChanging] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)

  // Native paginated state
  const [nativeState, setNativeState] = useState({
    items: [],
    albums: [],
    total: 0,
    filteredTotal: 0,
    hasMore: false,
    loading: false,
    loadingMore: false,
    loadedFilter: null,
  })

  const longPressRef = useRef(null)
  const longPressFiredIdRef = useRef(null)
  const pinchRef = useRef(null)
  const densityTimerRef = useRef(null)
  const [thumbLoader] = useState(() => createThumbnailLoader())
  const tileCallbacksRef = useRef(new Map())
  const tileObserverRef = useRef(null)
  const loadMoreSentinelRef = useRef(null)

  useEffect(() => {
    const lpRef = longPressRef
    const dTimerRef = densityTimerRef
    return () => {
      thumbLoader.clear()
      if (dTimerRef.current) clearTimeout(dTimerRef.current)
      if (lpRef.current?.timer) clearTimeout(lpRef.current.timer)
    }
  }, [thumbLoader])

  // Shared IntersectionObserver for lazy thumbnail loading
  const getTileObserver = useCallback(() => {
    if (tileObserverRef.current || typeof IntersectionObserver === 'undefined') {
      return tileObserverRef.current
    }
    tileObserverRef.current = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const cb = tileCallbacksRef.current.get(entry.target)
          if (cb) {
            tileCallbacksRef.current.delete(entry.target)
            tileObserverRef.current?.unobserve(entry.target)
            cb()
          }
        }
      },
      { rootMargin: '240px 0px' }
    )
    return tileObserverRef.current
  }, [])

  useEffect(() => {
    const callbacks = tileCallbacksRef.current
    return () => {
      tileObserverRef.current?.disconnect()
      tileObserverRef.current = null
      callbacks.clear()
    }
  }, [])

  const registerTileObserver = useCallback(
    (el, onVisible) => {
      const obs = getTileObserver()
      if (!obs) {
        onVisible()
        return () => {}
      }
      tileCallbacksRef.current.set(el, onVisible)
      obs.observe(el)
      return () => {
        tileCallbacksRef.current.delete(el)
        obs.unobserve(el)
      }
    },
    [getTileObserver]
  )

  const requestThumbnail = useCallback(
    (nativeId, maxPx) => thumbLoader.requestThumbnail(nativeId, maxPx),
    [thumbLoader]
  )

  const getCachedThumbnail = useCallback(
    (nativeId, maxPx) => thumbLoader.getCached(nativeId, maxPx),
    [thumbLoader]
  )

  // Normalized prop photos (fallback for non-native / browser fixture mode)
  const normalizedPropPhotos = useMemo(
    () => (Array.isArray(photos) ? photos : []).map((p, idx) => normalizePhotoItem(p, idx)),
    [photos]
  )

  const folderChips = useMemo(() => {
    if (nativeMode) {
      return buildFolderChips(nativeState.albums, nativeState.items, nativeState.total || nativeState.items.length)
    }
    return buildFolderChips([], normalizedPropPhotos, normalizedPropPhotos.length)
  }, [nativeMode, nativeState.albums, nativeState.items, nativeState.total, normalizedPropPhotos])

  const activeChip = useMemo(
    () => folderChips.find((c) => c.id === filter) || folderChips[0],
    [folderChips, filter]
  )

  const activeApiAlbum = activeChip?.apiAlbum || ''
  const permissionGranted = photosAccess === 'allowed' || photosAccess === 'limited'

  // Incremental page 0 load on native Android
  useEffect(() => {
    if (!nativeMode || !permissionGranted) return undefined
    let active = true
    Promise.resolve()
      .then(() => {
        if (!active) return null
        setNativeState((prev) => ({ ...prev, loading: true }))
        return loadPhotosPage({
          offset: 0,
          limit: PHOTOS_PAGE_SIZE,
          album: activeApiAlbum,
        })
      })
      .then((page) => {
        if (!active || !page) return
        setNativeState({
          items: page.items,
          albums: page.albums.length > 0 ? page.albums : [],
          total: page.total,
          filteredTotal: page.filteredTotal,
          hasMore: page.hasMore,
          loading: false,
          loadingMore: false,
          loadedFilter: filter,
        })
      })
      .catch(() => {
        if (!active) return
        setNativeState((prev) => ({ ...prev, loading: false }))
      })
    return () => {
      active = false
    }
  }, [nativeMode, permissionGranted, activeApiAlbum, filter, refreshTick])

  const loadNextPage = useCallback(() => {
    if (!nativeMode || !permissionGranted) return
    setNativeState((prev) => {
      if (prev.loading || prev.loadingMore || !prev.hasMore) return prev
      const nextOffset = prev.items.length
      loadPhotosPage({
        offset: nextOffset,
        limit: PHOTOS_PAGE_SIZE,
        album: activeApiAlbum,
      })
        .then((page) => {
          setNativeState((curr) => {
            if (curr.loadedFilter !== prev.loadedFilter) return curr
            return {
              ...curr,
              items: mergePhotoPages(curr.items, page.items),
              albums: page.albums.length > 0 ? page.albums : curr.albums,
              total: page.total || curr.total,
              filteredTotal: page.filteredTotal || curr.filteredTotal,
              hasMore: page.hasMore,
              loadingMore: false,
            }
          })
        })
        .catch(() => {
          setNativeState((curr) => ({ ...curr, loadingMore: false }))
        })
      return { ...prev, loadingMore: true }
    })
  }, [nativeMode, permissionGranted, activeApiAlbum])

  // Auto-load next page as user scrolls near bottom
  useEffect(() => {
    if (!nativeMode || !nativeState.hasMore || nativeState.loading || nativeState.loadingMore) {
      return undefined
    }
    const sentinel = loadMoreSentinelRef.current
    if (!sentinel || typeof IntersectionObserver === 'undefined') return undefined
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          loadNextPage()
        }
      },
      { rootMargin: '320px 0px' }
    )
    obs.observe(sentinel)
    return () => obs.disconnect()
  }, [nativeMode, nativeState.hasMore, nativeState.loading, nativeState.loadingMore, loadNextPage])

  const rawSourceItems = useMemo(() => {
    if (nativeMode) {
      if (nativeState.items.length > 0 || nativeState.loading || nativeState.loadedFilter === filter) {
        return nativeState.items
      }
    }
    return normalizedPropPhotos
  }, [nativeMode, nativeState.items, nativeState.loading, nativeState.loadedFilter, filter, normalizedPropPhotos])

  const filteredPhotos = useMemo(
    () => rawSourceItems.filter((item) => folderMatches(item, filter)),
    [rawSourceItems, filter]
  )

  const { sortedItems, groups } = useMemo(
    () => sortAndGroupPhotosByDate(filteredPhotos),
    [filteredPhotos]
  )

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds])

  const applyGridDensity = useCallback((nextCols) => {
    const clamped = clampGridDensity(nextCols)
    setGridCols((prev) => {
      if (prev === clamped) return prev
      saveGridDensity(clamped)
      setDensityChanging(true)
      if (densityTimerRef.current) clearTimeout(densityTimerRef.current)
      densityTimerRef.current = setTimeout(() => setDensityChanging(false), 220)
      return clamped
    })
  }, [])

  const handleCycleDensity = () => {
    const next = cycleGridDensity(gridCols)
    triggerHaptic('light')
    applyGridDensity(next)
  }

  const handleFilterChange = (nextFilter) => {
    setFilter(nextFilter)
    if (!nativeMode) {
      const nextVisible = new Set(
        rawSourceItems.filter((p) => folderMatches(p, nextFilter)).map((p) => p.id)
      )
      setSelectedIds((prev) => prev.filter((id) => nextVisible.has(id)))
    } else {
      setSelectedIds([])
    }
    setPreviewItemId(null)
  }

  const togglePhoto = useCallback((id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }, [])

  const cancelLongPress = useCallback(() => {
    if (longPressRef.current?.timer) {
      clearTimeout(longPressRef.current.timer)
    }
    longPressRef.current = null
  }, [])

  const handleTilePointerDown = useCallback(
    (item, e) => {
      if (e.button && e.button !== 0) return
      if (pinchRef.current) return
      longPressFiredIdRef.current = null
      cancelLongPress()
      const startX = e.clientX
      const startY = e.clientY
      const timer = setTimeout(() => {
        longPressRef.current = null
        longPressFiredIdRef.current = item.id
        triggerHaptic('selection')
        setSelectionMode(true)
        setSelectedIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))
        setPreviewItemId(item.id)
      }, 380)
      longPressRef.current = { id: item.id, x: startX, y: startY, timer }
    },
    [cancelLongPress]
  )

  const handleTilePointerMove = useCallback(
    (e) => {
      const lp = longPressRef.current
      if (!lp) return
      const dist = Math.hypot((e.clientX || 0) - lp.x, (e.clientY || 0) - lp.y)
      if (dist > 10) {
        cancelLongPress()
      }
    },
    [cancelLongPress]
  )

  const handleTileClick = useCallback(
    (item) => {
      if (longPressFiredIdRef.current === item.id) {
        longPressFiredIdRef.current = null
        return
      }
      if (selectionMode) {
        triggerHaptic('light')
        togglePhoto(item.id)
        return
      }
      setPreviewItemId(item.id)
    },
    [selectionMode, togglePhoto]
  )

  const handleGridTouchStart = (e) => {
    if (e.touches && e.touches.length === 2) {
      cancelLongPress()
      pinchRef.current = {
        dist: touchDistance(e.touches[0], e.touches[1]),
        cols: gridCols,
      }
    }
  }

  const handleGridTouchMove = (e) => {
    if (!e.touches || e.touches.length !== 2 || !pinchRef.current) return
    const currentDist = touchDistance(e.touches[0], e.touches[1])
    if (pinchRef.current.dist <= 0) return
    const scale = currentDist / pinchRef.current.dist
    const nextCols = computeNextGridDensity(pinchRef.current.cols, scale)
    if (nextCols !== pinchRef.current.cols) {
      triggerHaptic('light')
      applyGridDensity(nextCols)
      pinchRef.current = { dist: currentDist, cols: nextCols }
    }
  }

  const handleGridTouchEnd = (e) => {
    if (!e.touches || e.touches.length < 2) {
      pinchRef.current = null
    }
  }

  const handleGridWheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    if (e.deltaY < 0) applyGridDensity(gridCols - 1)
    else if (e.deltaY > 0) applyGridDensity(gridCols + 1)
  }

  const selectedItems = useMemo(
    () => sortedItems.filter((p) => selectedIdSet.has(p.id)),
    [sortedItems, selectedIdSet]
  )
  const count = selectedItems.length

  const previewIndex = useMemo(
    () => (previewItemId ? sortedItems.findIndex((p) => p.id === previewItemId) : -1),
    [sortedItems, previewItemId]
  )
  const previewItem = previewIndex >= 0 ? sortedItems[previewIndex] : null

  const totalDisplayCount = nativeMode
    ? (filter === 'all' ? (nativeState.total || sortedItems.length) : (nativeState.filteredTotal || sortedItems.length))
    : sortedItems.length

  const thumbMaxPx = gridCols <= 2 ? 420 : gridCols === 3 ? 300 : 220

  const handleConfirmSend = () => {
    if (count === 0) return
    onSendSelectedPhotos(selectedItems, { stripLocation: stripPhotoLocation })
    setSendSheetOpen(false)
    setSelectedIds([])
    setSelectionMode(false)
  }

  return (
    <Phase3SkyShell
      title="Photos"
      subtitle={totalDisplayCount > 0 ? `Visible on your PC · ${totalDisplayCount} items` : 'Visible on your PC'}
      onBack={onBack}
      screenName="photos"
      rightAction={
        selectionMode || count > 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <AppButton
              variant="plain"
              className="m2-icon-btn m3-header-pill-btn"
              onClick={() => setSelectedIds(sortedItems.map((p) => p.id))}
            >
              Select all
            </AppButton>
            <AppButton
              variant="plain"
              className="m2-icon-btn m3-header-pill-btn"
              onClick={() => {
                setSelectionMode(false)
                setSelectedIds([])
              }}
            >
              Done
            </AppButton>
          </div>
        ) : (
          <AppButton
            variant="plain"
            className="m2-icon-btn m3-header-pill-btn"
            aria-label="Enter multi-select mode"
            onClick={() => setSelectionMode(true)}
          >
            Select
          </AppButton>
        )
      }
      footer={
        <footer className="m3-bottom-bar">
          {(selectionMode || count > 0) && (
            <AppButton
              variant="plain"
              className="m3-btn m3-btn--secondary"
              style={{ flex: 'none', padding: '0 16px' }}
              onClick={() => {
                setSelectedIds([])
                setSelectionMode(false)
              }}
            >
              Clear
            </AppButton>
          )}
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            disabled={count === 0 || !permissionGranted}
            aria-live="polite"
            onClick={() => setSendSheetOpen(true)}
          >
            {count > 0 ? `Send ${count} selected` : 'Send selected'}
          </AppButton>
        </footer>
      }
    >
      <div className="m3-folder-strip" role="tablist" aria-label="Photo folders">
        {folderChips.map((chip) => {
          const active = chip.id === filter
          return (
            <AppButton
              key={chip.id}
              variant="plain"
              role="tab"
              aria-selected={active}
              className={`m3-folder-chip${active ? ' is-active' : ''}`}
              onClick={() => handleFilterChange(chip.id)}
            >
              {chip.id !== 'all' && <Folder size={13} strokeWidth={2} aria-hidden="true" />}
              <span>{chip.label}</span>
              {typeof chip.count === 'number' && chip.count > 0 && (
                <span className="m3-folder-count">{chip.count}</span>
              )}
            </AppButton>
          )
        })}
      </div>

      {(photosAccess === 'unasked' || photosAccess === 'denied') && (
        <PermissionGateCard
          title="Allow Photos and videos on this phone"
          body="Open Android App Settings -> Permissions -> Photos and videos and select Always allow all so every photo shows here and on your PC."
          denied={photosAccess === 'denied'}
          onGrant={onRequestPhotoPermission}
          onOpenSettings={onOpenPhotoSettings || onRequestPhotoPermission}
        />
      )}

      {photosAccess === 'limited' && (
        <div className="m3-banner m3-banner--info" role="status">
          <ImageIcon size={18} strokeWidth={1.8} color="#0A5FE0" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>Limited photo access</b>
            <span>Only selected photos are visible. Set Photos and videos to Always allow all in phone settings.</span>
          </span>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <AppButton
              variant="plain"
              className="m3-row-trail"
              onClick={() => {
                setRefreshTick((t) => t + 1)
                onRefreshPhotos?.()
              }}
            >
              Refresh
            </AppButton>
            <AppButton
              variant="plain"
              className="m3-row-trail"
              onClick={onOpenPhotoSettings || onRequestPhotoPermission}
            >
              Allow all
            </AppButton>
          </div>
        </div>
      )}

      {!pcConnected && (
        <div className="m3-banner m3-banner--warn" role="status">
          <WifiOff size={18} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>{pcName} is offline</b>
            <span>Selected photos will queue with Send when reconnected.</span>
          </span>
          <AppButton variant="plain" className="m3-row-trail" onClick={onOpenDisconnected}>
            Reconnect
          </AppButton>
        </div>
      )}

      {permissionGranted && (
        <>
          <div className="m3-photo-toolbar">
            <span className="m3-photo-summary m3-tabular">
              {selectionMode
                ? count > 0
                  ? `${count} selected · Tap to toggle, hold to preview`
                  : 'Tap photos to select · Hold to preview'
                : `${sortedItems.length}${totalDisplayCount > sortedItems.length ? ` of ${totalDisplayCount}` : ''} ${activeChip?.label === 'All Photos' ? 'items' : `in ${activeChip?.label || filter}`}`}
            </span>
            <AppButton
              variant="plain"
              className="m3-density-btn"
              aria-label={`Grid density ${gridCols} columns, tap to cycle`}
              onClick={handleCycleDensity}
            >
              <LayoutGrid size={14} strokeWidth={2} />
              <span className="m3-tabular">{gridCols}×</span>
            </AppButton>
          </div>

          {nativeMode && nativeState.loading && sortedItems.length === 0 ? (
            <div
              className="m3-photo-grid"
              style={{ '--m3-photo-cols': gridCols }}
              aria-busy="true"
              aria-label="Loading photos"
            >
              {Array.from({ length: gridCols * 4 }).map((_, i) => (
                <div key={i} className="m3-photo-tile m3-photo-skeleton" />
              ))}
            </div>
          ) : sortedItems.length === 0 ? (
            <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
              <ImageIcon size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: 15, fontWeight: 600 }}>No items in {activeChip?.label || filter}</p>
              <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
                Take a photo or switch back to All Photos to select items.
              </p>
            </div>
          ) : (
            <div
              className={`m3-photo-groups-wrap${densityChanging ? ' is-density-changing' : ''}`}
              style={{ '--m3-photo-cols': gridCols }}
              data-grid-cols={gridCols}
              onTouchStart={handleGridTouchStart}
              onTouchMove={handleGridTouchMove}
              onTouchEnd={handleGridTouchEnd}
              onTouchCancel={handleGridTouchEnd}
              onWheel={handleGridWheel}
            >
              {groups.map((group) => (
                <section key={group.key} className="m3-photo-date-section" aria-label={group.label}>
                  <header className="m3-photo-date-header">
                    <span>{group.label}</span>
                    <span className="m3-photo-date-count m3-tabular">{group.items.length}</span>
                  </header>
                  <div className="m3-photo-grid" role="grid" aria-label={`${group.label} photo grid`}>
                    {group.items.map((item) => (
                      <PhotoTile
                        key={item.id}
                        item={item}
                        selected={selectedIdSet.has(item.id)}
                        selectionMode={selectionMode}
                        thumbMaxPx={thumbMaxPx}
                        registerTileObserver={registerTileObserver}
                        requestThumbnail={requestThumbnail}
                        getCachedThumbnail={getCachedThumbnail}
                        onTilePointerDown={handleTilePointerDown}
                        onTilePointerMove={handleTilePointerMove}
                        onTilePointerUp={cancelLongPress}
                        onTilePointerCancel={cancelLongPress}
                        onTileClick={handleTileClick}
                      />
                    ))}
                  </div>
                </section>
              ))}

              {nativeMode && nativeState.hasMore && (
                <div ref={loadMoreSentinelRef} className="m3-photo-load-more">
                  <AppButton
                    variant="plain"
                    className="m3-btn m3-btn--secondary"
                    disabled={nativeState.loadingMore}
                    onClick={loadNextPage}
                  >
                    {nativeState.loadingMore ? (
                      <>
                        <Loader2 size={15} className="m3-spin" />
                        <span>Loading more photos…</span>
                      </>
                    ) : (
                      <span>Load more ({Math.max(0, totalDisplayCount - sortedItems.length)} remaining)</span>
                    )}
                  </AppButton>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {previewItem && (
        <PhotoPreviewSheet
          item={previewItem}
          index={previewIndex}
          totalCount={sortedItems.length}
          selected={selectedIdSet.has(previewItem.id)}
          canSend={permissionGranted}
          pcConnected={pcConnected}
          pcName={pcName}
          requestHiResThumb={requestThumbnail}
          onToggleSelect={(id) => {
            triggerHaptic('light')
            setSelectionMode(true)
            togglePhoto(id)
          }}
          onSendOne={(item) => {
            onSendSelectedPhotos([item], { stripLocation: stripPhotoLocation })
            setPreviewItemId(null)
          }}
          onPrev={() => {
            if (previewIndex > 0) setPreviewItemId(sortedItems[previewIndex - 1].id)
          }}
          onNext={() => {
            if (previewIndex < sortedItems.length - 1) setPreviewItemId(sortedItems[previewIndex + 1].id)
          }}
          onClose={() => setPreviewItemId(null)}
        />
      )}

      {sendSheetOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Send selected photos">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Send {count} {count === 1 ? 'item' : 'items'} to {pcName}</h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              Destination: {pcName} · Phone photos. Originals stay on this phone.
            </p>
            <div className="m2-group m3-group">
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Remove location data</b>
                  <span>Strip GPS EXIF metadata before sending</span>
                </span>
                <Phase2Switch
                  label="Remove location data"
                  checked={stripPhotoLocation}
                  onToggle={(next) => {
                    onChangeStripLocation(next)
                    onToast(next ? 'Location metadata will be stripped' : 'Sending with original metadata')
                  }}
                />
              </div>
            </div>
            <div className="m3-action-row">
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setSendSheetOpen(false)}>
                Cancel
              </AppButton>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={handleConfirmSend}>
                {pcConnected ? 'Send now' : 'Send when reconnected'}
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}
