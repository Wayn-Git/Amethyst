import { useState, useMemo, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { HeaderCircleButton, ListRowCard, SectionLabel, BottomSheet, Skeleton } from '../libraryUi.jsx'
import { INK, MUTED, BLUE, BLUE_SOFT, DEEP_BLUE, CARD_SHADOW, LINE, DANGER_RED } from './tokens.js'
import { api } from '../../../api.js'
import { shareContentNative } from '../../liveBridge.js'
import ConfirmDeleteModal from './ConfirmDeleteModal.jsx'
import { CollectionCover } from './LibraryCollectionsView.jsx'
import AmethystMap from './map/AmethystMap.jsx'
import { extractLocationItem } from './map/geoEngine.js'

const SORT_CHIPS = [
  { id: 'recent', label: 'Recent' },
  { id: 'type', label: 'Type' },
  { id: 'a_to_z', label: 'A to Z' },
  { id: 'wishlist', label: 'Wishlist only' },
]

export default function CollectionDetailView({
  collection,
  items = [],
  allLibraryItems = [],
  onBack,
  onSelectItem,
  onOpenItem,
  onAddSaves,
  onShare,
  onMore,
  onDiscussWithAgent,
  onUpdateCollection,
  onDeleteCollection,
  showToast,
}) {
  const handleSelect = onSelectItem || onOpenItem
  const [activeSort, setActiveSort] = useState('recent')
  const [viewMode, setViewMode] = useState('list')

  // Hide mobile bottom nav when collection detail is open
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('amethyst:nav:hide'))
    return () => {
      window.dispatchEvent(new CustomEvent('amethyst:nav:show'))
    }
  }, [])

  // Instantly match items from allLibraryItems
  const matchedFromAll = useMemo(() => {
    if (!collection) return []
    const cId = collection.id
    const cTitle = (collection.title || '').trim().toLowerCase()
    return (allLibraryItems || []).filter((it) => {
      if (it.collection_details?.some((c) => c.id === cId || (c.title && c.title.toLowerCase() === cTitle))) return true
      if (it.collections?.some((t) => typeof t === 'string' && t.toLowerCase() === cTitle)) return true
      if (typeof it.collection === 'string' && it.collection.toLowerCase() === cTitle) return true
      return false
    })
  }, [allLibraryItems, collection])

  // Live collection state
  const [collectionDetail, setCollectionDetail] = useState(collection || {})
  const [collectionItems, setCollectionItems] = useState(() => (items?.length ? items : matchedFromAll))
  const [loading, setLoading] = useState(true)

  // In-collection search & tag filters
  const [collectionSearch, setCollectionSearch] = useState('')
  const [activeTag, setActiveTag] = useState(null)

  const isFavorite = Boolean(collectionDetail?.is_favorite || collectionDetail?.favorite)

  const handleToggleFavorite = async () => {
    const next = !isFavorite
    setCollectionDetail((prev) => ({ ...prev, is_favorite: next, favorite: next }))
    onUpdateCollection?.({ ...collectionDetail, is_favorite: next, favorite: next })
    showToast?.(next ? 'Collection added to favorites' : 'Removed from favorites', 'success')
    try {
      await api.updateLibraryList(collection.id, { is_favorite: next, favorite: next })
    } catch (err) {
      showToast?.('Could not update favorite', 'error')
    }
  }

  useEffect(() => {
    if (!items?.length && matchedFromAll.length > 0) {
      setCollectionItems(matchedFromAll)
    }
  }, [matchedFromAll, items])

  // Modals & Sheets
  const [addSavesOpen, setAddSavesOpen] = useState(false)
  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerKind, setPickerKind] = useState('all')
  const [pickerTag, setPickerTag] = useState(null)
  const [sessionAddedIds, setSessionAddedIds] = useState(() => new Set())
  const [moreSheetOpen, setMoreSheetOpen] = useState(false)
  const [renameModalOpen, setRenameModalOpen] = useState(false)
  const [renameTitle, setRenameTitle] = useState(collection?.title || '')
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [savingAction, setSavingAction] = useState(false)

  // Fetch full collection details & members
  useEffect(() => {
    if (!collection?.id) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    api
      .getLibraryListDetail(collection.id)
      .then((res) => {
        if (!cancelled && res) {
          setCollectionDetail((prev) => ({ ...prev, ...res }))
          if (Array.isArray(res.items) && res.items.length > 0) {
            setCollectionItems(res.items)
          } else if (matchedFromAll.length > 0) {
            setCollectionItems(matchedFromAll)
          }
        }
      })
      .catch((err) => {
        console.warn('Could not load collection details:', err)
        if (matchedFromAll.length > 0) {
          setCollectionItems(matchedFromAll)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [collection?.id, matchedFromAll])

  const collectionTags = useMemo(() => {
    const set = new Set()
    for (const it of collectionItems) {
      const list = Array.isArray(it.tags)
        ? it.tags
        : typeof it.tags === 'string'
        ? it.tags.split(',').map((t) => t.trim()).filter(Boolean)
        : []
      for (const t of list) set.add(t.replace(/^#/, ''))
    }
    return Array.from(set).slice(0, 15)
  }, [collectionItems])

  const filteredItems = useMemo(() => {
    let list = [...collectionItems]
    if (collectionSearch.trim()) {
      const q = collectionSearch.toLowerCase().trim()
      list = list.filter((it) => {
        const text = `${it.title || ''} ${it.notes || ''} ${it.text || ''} ${it.author || ''} ${it.url || ''} ${it.kind || ''}`.toLowerCase()
        return text.includes(q)
      })
    }
    if (activeTag) {
      list = list.filter((it) => {
        const raw = Array.isArray(it.tags) ? it.tags.join(' ') : String(it.tags || '')
        return raw.toLowerCase().includes(activeTag.toLowerCase())
      })
    }
    if (activeSort === 'wishlist') {
      list = list.filter((it) => it.progress === 'unstarted' || it.progress === 'wishlist')
    } else if (activeSort === 'a_to_z') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    } else if (activeSort === 'type') {
      list.sort((a, b) => (a.kind || '').localeCompare(b.kind || ''))
    }
    return list
  }, [collectionItems, collectionSearch, activeTag, activeSort])

  // Extract places with coordinates for map view
  const collectionPlaces = useMemo(() => {
    return collectionItems
      .map((it) => extractLocationItem(it))
      .filter(Boolean)
  }, [collectionItems])

  // Items in user's library that are NOT yet in this collection
  const availableToAdd = useMemo(() => {
    const existingIds = new Set(collectionItems.map((it) => it.id))
    return (allLibraryItems || []).filter((it) => !existingIds.has(it.id))
  }, [allLibraryItems, collectionItems])

  // Filter chips in Add Saves Picker
  const pickerKinds = useMemo(() => {
    const kinds = new Set()
    for (const it of availableToAdd) {
      if (it.kind) kinds.add(it.kind)
    }
    return Array.from(kinds).sort()
  }, [availableToAdd])

  const pickerTags = useMemo(() => {
    const tags = new Set()
    for (const it of availableToAdd) {
      const list = Array.isArray(it.tags)
        ? it.tags
        : typeof it.tags === 'string'
        ? it.tags.split(',').map((t) => t.trim()).filter(Boolean)
        : []
      for (const t of list) tags.add(t.replace(/^#/, ''))
    }
    return Array.from(tags).slice(0, 15)
  }, [availableToAdd])

  const filteredAvailableToAdd = useMemo(() => {
    let list = availableToAdd
    if (pickerKind !== 'all') {
      list = list.filter((it) => (it.kind || '').toLowerCase() === pickerKind.toLowerCase())
    }
    if (pickerTag) {
      list = list.filter((it) => {
        const raw = Array.isArray(it.tags) ? it.tags.join(' ') : String(it.tags || '')
        return raw.toLowerCase().includes(pickerTag.toLowerCase())
      })
    }
    if (pickerQuery.trim()) {
      const tokens = pickerQuery.toLowerCase().split(/\s+/).filter(Boolean)
      list = list.filter((it) => {
        const hay = `${it.title || ''} ${it.notes || ''} ${it.text || ''} ${it.author || ''} ${it.url || ''} ${it.kind || ''} ${Array.isArray(it.tags) ? it.tags.join(' ') : it.tags || ''}`.toLowerCase()
        return tokens.every((tok) => hay.includes(tok))
      })
    }
    return list
  }, [availableToAdd, pickerKind, pickerTag, pickerQuery])

  const handleAddItem = async (item) => {
    if (!collection?.id || !item?.id) return
    setCollectionItems((prev) => [item, ...prev])
    setSessionAddedIds((prev) => new Set(prev).add(item.id))
    showToast?.(`Added "${item.title || 'item'}" to collection`, 'success')
    try {
      await api.addLibraryListMember(collection.id, { item_id: item.id })
    } catch (err) {
      console.warn('Backend add member deferred / offline:', err)
    }
  }

  const handleRemoveItem = async (itemId) => {
    if (!collection?.id || !itemId) return
    const removed = collectionItems.find((it) => it.id === itemId)
    setCollectionItems((prev) => prev.filter((it) => it.id !== itemId))
    showToast?.('Removed from collection', 'success', 'Undo', async () => {
      if (removed) {
        setCollectionItems((prev) => [removed, ...prev])
        try {
          await api.addLibraryListMember(collection.id, { item_id: itemId })
        } catch {}
      }
    })
    try {
      await api.removeLibraryListMember(collection.id, { item_id: itemId })
    } catch (err) {
      if (removed) setCollectionItems((prev) => [removed, ...prev])
      showToast?.(`Could not remove item: ${err.message}`, 'error')
    }
  }

  const handleShareCollection = async () => {
    if (onShare) {
      onShare()
      return
    }
    const shareTitle = collectionDetail?.title || 'Collection'
    const lines = displayedItems.slice(0, 15).map((it) => [it.title, it.url].filter(Boolean).join(' — '))
    const res = await shareContentNative({
      title: shareTitle,
      text: lines.length ? `${shareTitle}\n${lines.join('\n')}` : `Collection: ${shareTitle}`,
    })
    if (res === 'copied') showToast?.('Collection copied to clipboard', 'success')
  }

  const handleRenameSubmit = async (e) => {
    e?.preventDefault()
    const clean = renameTitle.trim()
    if (!clean || savingAction || !collection?.id) return
    setSavingAction(true)
    try {
      await api.updateLibraryList(collection.id, { title: clean })
      setCollectionDetail((prev) => ({ ...prev, title: clean }))
      onUpdateCollection?.({ ...collectionDetail, title: clean })
      showToast?.(`Renamed to "${clean}"`, 'success')
      setRenameModalOpen(false)
    } catch (err) {
      showToast?.(`Could not rename: ${err.message}`, 'error')
    } finally {
      setSavingAction(false)
    }
  }

  const handleDeleteCollection = async () => {
    if (!collection?.id || savingAction) return
    setSavingAction(true)
    try {
      await api.deleteLibraryList(collection.id)
      setDeleteModalOpen(false)
      onDeleteCollection?.(collection.id)
      onBack?.()
    } catch (err) {
      showToast?.(`Could not delete collection: ${err.message}`, 'error')
    } finally {
      setSavingAction(false)
    }
  }

  return (
    <motion.div
      initial={{ x: '100%', opacity: 0.95 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: '100%', opacity: 0.95 }}
      transition={{ type: 'spring', damping: 32, stiffness: 360, mass: 0.8 }}
      style={{
        position: 'fixed',
        inset: 0,
        background: '#F2F2F7',
        zIndex: 120,
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        boxSizing: 'border-box',
        boxShadow: '-8px 0 32px rgba(0, 0, 0, 0.12)',
        willChange: 'transform',
      }}
    >
      {/* Pinned Top Bar matching MobileLibraryItem.jsx */}
      <div
        style={{
          flexShrink: 0,
          background: '#F2F2F7',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: 'calc(env(safe-area-inset-top, 0px) + 12px) 16px 8px',
          zIndex: 50,
        }}
      >
        <button
          type="button"
          aria-label="Back"
          className="libi-glass"
          onClick={onBack}
          style={{
            width: 46,
            height: 46,
            borderRadius: 23,
            border: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--card)',
            cursor: 'pointer',
          }}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            aria-label="Add saves"
            className="libi-glass"
            onClick={() => setAddSavesOpen(true)}
            style={{
              width: 46,
              height: 46,
              borderRadius: 23,
              border: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--card)',
              cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>

          <button
            type="button"
            aria-label="Share collection"
            className="libi-glass"
            onClick={handleShareCollection}
            style={{
              width: 46,
              height: 46,
              borderRadius: 23,
              border: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--card)',
              cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
            </svg>
          </button>

          <button
            type="button"
            aria-label="More options"
            className="libi-glass"
            onClick={() => setMoreSheetOpen(true)}
            style={{
              width: 46,
              height: 46,
              borderRadius: 23,
              border: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--card)',
              cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="5.5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="18.5" cy="12" r="1.8" />
            </svg>
          </button>
        </div>
      </div>

      {/* Main Scrollable Content Area */}
      <main
        className="libi-scroll"
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          padding: '4px 16px 140px',
          boxSizing: 'border-box',
          width: '100%',
        }}
      >
        {/* Collection Hero Header: 68pt cover mosaic + 32/800 title */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 12 }}>
            <div
              style={{
                width: 68,
                height: 68,
                borderRadius: 20,
                overflow: 'hidden',
                flex: 'none',
                boxShadow: CARD_SHADOW,
                background: '#E4EDFC',
              }}
            >
              <CollectionCover
                collection={collectionDetail}
                items={collectionItems}
                allItems={allLibraryItems}
              />
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: 30,
                  lineHeight: '36px',
                  fontWeight: 800,
                  color: INK,
                  letterSpacing: '-0.03em',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {collectionDetail?.title || 'Collection'}
              </h1>
              <div style={{ fontSize: 14, color: MUTED, marginTop: 4 }}>
                {collectionItems.length} {collectionItems.length === 1 ? 'save' : 'saves'} · Updated today
              </div>
            </div>
          </div>

          {/* Search bar inside collection */}
          <div style={{ marginBottom: 10 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                height: 42,
                padding: '0 14px',
                borderRadius: 14,
                background: '#FFFFFF',
                border: '1px solid #D8D8DE',
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={MUTED} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <path d="M21 21l-4.35-4.35" />
              </svg>
              <input
                type="text"
                value={collectionSearch}
                onChange={(e) => setCollectionSearch(e.target.value)}
                placeholder="Search in this collection…"
                aria-label="Search saves in this collection"
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: 0,
                  outline: 'none',
                  background: 'transparent',
                  fontSize: 14,
                  color: INK,
                }}
              />
              {collectionSearch && (
                <button
                  type="button"
                  onClick={() => setCollectionSearch('')}
                  style={{
                    border: 0,
                    background: 'transparent',
                    color: MUTED,
                    cursor: 'pointer',
                    padding: 4,
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* Tags filter row */}
          {collectionTags.length > 0 && (
            <div
              style={{
                display: 'flex',
                gap: 6,
                overflowX: 'auto',
                WebkitOverflowScrolling: 'touch',
                paddingBottom: 8,
                scrollbarWidth: 'none',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTag(null)}
                style={{
                  flex: 'none',
                  height: 28,
                  padding: '0 12px',
                  borderRadius: 14,
                  border: !activeTag ? 'none' : '1px solid #D8D8DE',
                  background: !activeTag ? BLUE : '#FFFFFF',
                  color: !activeTag ? '#FFFFFF' : INK,
                  fontSize: 12,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                All tags
              </button>
              {collectionTags.map((tag) => {
                const on = activeTag === tag
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setActiveTag(on ? null : tag)}
                    style={{
                      flex: 'none',
                      height: 28,
                      padding: '0 12px',
                      borderRadius: 14,
                      border: on ? 'none' : '1px solid #D8D8DE',
                      background: on ? BLUE : '#FFFFFF',
                      color: on ? '#FFFFFF' : INK,
                      fontSize: 12,
                      fontWeight: 650,
                      cursor: 'pointer',
                    }}
                  >
                    #{tag}
                  </button>
                )
              })}
            </div>
          )}

          {/* Mode Switcher if collection has places */}
          {collectionPlaces.length > 0 && (
            <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                style={{
                  flex: 1,
                  height: 36,
                  borderRadius: 18,
                  border: 'none',
                  background: viewMode === 'list' ? INK : '#FFFFFF',
                  color: viewMode === 'list' ? '#FFFFFF' : INK,
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: 'pointer',
                  boxShadow: viewMode === 'list' ? '0 2px 8px rgba(0,0,0,0.12)' : 'none',
                  transition: 'all 0.18s ease',
                }}
              >
                List ({filteredItems.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('map')}
                style={{
                  flex: 1,
                  height: 36,
                  borderRadius: 18,
                  border: 'none',
                  background: viewMode === 'map' ? INK : '#FFFFFF',
                  color: viewMode === 'map' ? '#FFFFFF' : INK,
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  boxShadow: viewMode === 'map' ? '0 2px 8px rgba(0,0,0,0.12)' : 'none',
                  transition: 'all 0.18s ease',
                }}
              >
                <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/>
                  <line x1="8" y1="2" x2="8" y2="18"/>
                  <line x1="16" y1="6" x2="16" y2="22"/>
                </svg>
                Map ({collectionPlaces.length})
              </button>
            </div>
          )}

          {/* Filter / Sort chips row (only in list mode) */}
          {viewMode === 'list' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {SORT_CHIPS.map((chip) => {
                const on = activeSort === chip.id
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setActiveSort(chip.id)}
                    style={{
                      height: 34,
                      padding: '0 14px',
                      borderRadius: 17,
                      border: on ? 'none' : '1px solid #D8D8DE',
                      background: on ? INK : '#FFFFFF',
                      color: on ? '#FFFFFF' : INK,
                      fontSize: 13,
                      fontWeight: on ? 650 : 500,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Collection Map View */}
        {viewMode === 'map' && collectionPlaces.length > 0 ? (
          <div style={{ width: '100%', height: 420, borderRadius: 24, overflow: 'hidden', boxShadow: CARD_SHADOW, position: 'relative' }}>
            <AmethystMap
              locations={collectionPlaces}
              onSelectLocation={(raw) => handleSelect?.(raw)}
              initialStyle="liberty"
              showControls={true}
              showRecenter={true}
              showStyleSwitcher={true}
            />
          </div>
        ) : (
          /* Items list */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {loading && collectionItems.length === 0 ? (
            <>
              <Skeleton height={88} radius={22} />
              <Skeleton height={88} radius={22} />
              <Skeleton height={88} radius={22} />
            </>
          ) : filteredItems.length > 0 ? (
            filteredItems.map((item) => (
              <div key={item.id} style={{ position: 'relative' }}>
                <ListRowCard
                  item={item}
                  onClick={() => handleSelect?.(item)}
                />
              </div>
            ))
          ) : collectionSearch || activeTag ? (
            <div style={{ textAlign: 'center', padding: '32px 16px', background: '#FFFFFF', borderRadius: 22, boxShadow: CARD_SHADOW }}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>🔍</div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: INK }}>No matching saves found</h3>
              <p style={{ margin: '6px 0 14px', fontSize: 14, color: MUTED }}>Try checking your spelling or clearing filters.</p>
              <button
                type="button"
                onClick={() => {
                  setCollectionSearch('')
                  setActiveTag(null)
                }}
                style={{
                  height: 36,
                  padding: '0 16px',
                  borderRadius: 18,
                  border: 0,
                  background: BLUE,
                  color: '#fff',
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '32px 16px', background: '#FFFFFF', borderRadius: 22, boxShadow: CARD_SHADOW }}>
              <div style={{ fontSize: 36, marginBottom: 8 }}>📁</div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: INK }}>No saves in this collection</h3>
              <p style={{ margin: '6px 0 0', fontSize: 14, color: MUTED }}>Add articles, videos, recipes or notes below.</p>
            </div>
          )}

          {/* "Add saves to <name>" card button */}
          <button
            type="button"
            onClick={() => setAddSavesOpen(true)}
            style={{
              width: '100%',
              height: 52,
              borderRadius: 18,
              border: `1.5px dashed ${BLUE}`,
              background: BLUE_SOFT,
              color: DEEP_BLUE,
              fontSize: 15,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: 'pointer',
              margin: '8px 0 16px',
              boxSizing: 'border-box',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>Add saves to {collectionDetail?.title || 'collection'}</span>
          </button>
        </div>
      )}
      </main>

      {/* Floating Bottom Bar with Favorite Star & Discuss with Agent */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingLeft: 16,
          paddingRight: 16,
          paddingBottom: 'max(calc(env(safe-area-inset-bottom, 0px) + 16px), 24px)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          zIndex: 40,
          pointerEvents: 'none',
        }}
      >
        <button
          type="button"
          aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          className="libi-glass"
          onClick={handleToggleFavorite}
          style={{
            flex: 'none',
            width: 58,
            height: 58,
            borderRadius: 29,
            border: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            pointerEvents: 'auto',
          }}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill={isFavorite ? '#FF9500' : 'none'}
            stroke={isFavorite ? '#FF9500' : '#151517'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => {
            if (onDiscussWithAgent) {
              onDiscussWithAgent(collectionDetail)
            } else {
              showToast?.('Ready for agent analysis')
            }
          }}
          style={{
            flex: 1,
            height: 58,
            borderRadius: 29,
            border: 0,
            color: '#fff',
            fontSize: 17,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            cursor: 'pointer',
            pointerEvents: 'auto',
            background: 'rgba(21, 21, 23, 0.88)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
            <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" />
          </svg>
          Discuss with Agent
        </button>
      </div>

      {/* Add Saves Picker BottomSheet */}
      <BottomSheet
        open={addSavesOpen}
        onClose={() => {
          setAddSavesOpen(false)
          setPickerQuery('')
          setPickerKind('all')
          setPickerTag(null)
        }}
        title={`Add saves to ${collectionDetail?.title || 'collection'}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', maxHeight: '72vh' }}>
          {/* Sticky Search bar inside sheet */}
          <div style={{ padding: '0 16px 10px', flex: 'none' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                height: 44,
                padding: '0 14px',
                borderRadius: 14,
                background: '#FFFFFF',
                border: '1px solid #D8D8DE',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={MUTED} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <path d="M21 21l-4.35-4.35" />
              </svg>
              <input
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search saves by title, author, url..."
                aria-label="Search saves to add"
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: 0,
                  outline: 'none',
                  background: 'transparent',
                  fontSize: 15,
                  color: INK,
                }}
              />
              {pickerQuery && (
                <button
                  type="button"
                  onClick={() => setPickerQuery('')}
                  style={{
                    border: 0,
                    background: 'transparent',
                    color: MUTED,
                    cursor: 'pointer',
                    padding: 4,
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* Filter chips: kinds and tags */}
          {(pickerKinds.length > 0 || pickerTags.length > 0) && (
            <div
              style={{
                display: 'flex',
                gap: 8,
                padding: '0 16px 12px',
                overflowX: 'auto',
                WebkitOverflowScrolling: 'touch',
                flex: 'none',
                scrollbarWidth: 'none',
              }}
            >
              <button
                type="button"
                onClick={() => { setPickerKind('all'); setPickerTag(null); }}
                style={{
                  height: 32,
                  padding: '0 14px',
                  borderRadius: 16,
                  border: pickerKind === 'all' && !pickerTag ? 'none' : '1px solid #D8D8DE',
                  background: pickerKind === 'all' && !pickerTag ? INK : '#FFFFFF',
                  color: pickerKind === 'all' && !pickerTag ? '#FFFFFF' : INK,
                  fontSize: 13,
                  fontWeight: pickerKind === 'all' && !pickerTag ? 700 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flex: 'none',
                }}
              >
                All ({availableToAdd.length})
              </button>

              {pickerKinds.map((k) => {
                const active = pickerKind === k
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => { setPickerKind(active ? 'all' : k); }}
                    style={{
                      height: 32,
                      padding: '0 12px',
                      borderRadius: 16,
                      border: active ? 'none' : '1px solid #D8D8DE',
                      background: active ? BLUE : '#FFFFFF',
                      color: active ? '#FFFFFF' : INK,
                      fontSize: 13,
                      fontWeight: active ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      flex: 'none',
                      textTransform: 'capitalize',
                    }}
                  >
                    {k}
                  </button>
                )
              })}

              {pickerTags.map((tag) => {
                const active = pickerTag === tag
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => { setPickerTag(active ? null : tag); }}
                    style={{
                      height: 32,
                      padding: '0 12px',
                      borderRadius: 16,
                      border: active ? 'none' : '1px solid #D8D8DE',
                      background: active ? '#14703A' : '#FFFFFF',
                      color: active ? '#FFFFFF' : INK,
                      fontSize: 13,
                      fontWeight: active ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      flex: 'none',
                    }}
                  >
                    #{tag}
                  </button>
                )
              })}
            </div>
          )}

          {/* Items list */}
          <div
            style={{
              padding: '0 16px 24px',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              flex: 1,
            }}
          >
            {availableToAdd.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '36px 16px', color: MUTED }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>✓</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: INK }}>All saves added</div>
                <p style={{ margin: '6px 0 0', fontSize: 14 }}>
                  All your library saves are already in this collection.
                </p>
              </div>
            ) : filteredAvailableToAdd.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '36px 16px', color: MUTED }}>
                <div style={{ fontSize: 28, marginBottom: 8 }}>🔍</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: INK }}>No matching saves</div>
                <p style={{ margin: '6px 0 14px', fontSize: 14 }}>
                  No saves match your search or filter.
                </p>
                <button
                  type="button"
                  onClick={() => { setPickerQuery(''); setPickerKind('all'); setPickerTag(null); }}
                  style={{
                    height: 36,
                    padding: '0 16px',
                    borderRadius: 18,
                    border: '1px solid #D8D8DE',
                    background: '#FFFFFF',
                    color: INK,
                    fontSize: 13,
                    fontWeight: 650,
                    cursor: 'pointer',
                  }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredAvailableToAdd.map((it) => {
                  const isAdded = sessionAddedIds.has(it.id)
                  return (
                    <div
                      key={it.id}
                      onClick={() => !isAdded && handleAddItem(it)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: 12,
                        borderRadius: 18,
                        background: '#FFFFFF',
                        border: isAdded ? '1px solid #D0E8D7' : '1px solid #ECECF0',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                        cursor: isAdded ? 'default' : 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {/* Kind / Source icon tile */}
                      <div
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 12,
                          background: isAdded ? '#E8F5E9' : BLUE_SOFT,
                          color: isAdded ? '#14703A' : DEEP_BLUE,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 12,
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          flex: 'none',
                        }}
                      >
                        {it.kind?.slice(0, 3) || 'SAV'}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 15,
                            fontWeight: 650,
                            color: INK,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {it.title || 'Untitled save'}
                        </div>
                        <div style={{ fontSize: 13, color: MUTED, marginTop: 2, display: 'flex', gap: 6, alignItems: 'center' }}>
                          <span style={{ textTransform: 'capitalize' }}>{it.kind || 'Save'}</span>
                          {it.author && <span>· {it.author}</span>}
                          {it.site && !it.author && <span>· {it.site}</span>}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (!isAdded) handleAddItem(it)
                        }}
                        style={{
                          height: 34,
                          padding: '0 14px',
                          borderRadius: 17,
                          border: 0,
                          background: isAdded ? '#E8F5E9' : BLUE_SOFT,
                          color: isAdded ? '#14703A' : DEEP_BLUE,
                          fontSize: 13,
                          fontWeight: 700,
                          cursor: isAdded ? 'default' : 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          flex: 'none',
                        }}
                      >
                        {isAdded ? (
                          <>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M20 6L9 17l-5-5" />
                            </svg>
                            <span>Added</span>
                          </>
                        ) : (
                          '+ Add'
                        )}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </BottomSheet>

      {/* More Options Sheet */}
      <BottomSheet open={moreSheetOpen} onClose={() => setMoreSheetOpen(false)} title="Collection options">
        <div style={{ padding: '8px 16px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false)
              onDiscussWithAgent?.(collectionDetail)
            }}
            style={{
              width: '100%',
              height: 52,
              borderRadius: 16,
              border: '1px solid #ECECF0',
              background: '#FFFFFF',
              color: INK,
              fontSize: 16,
              fontWeight: 650,
              display: 'flex',
              alignItems: 'center',
              padding: '0 16px',
              gap: 12,
              cursor: 'pointer',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <span>Discuss collection with Agent</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false)
              setRenameTitle(collectionDetail?.title || '')
              setRenameModalOpen(true)
            }}
            style={{
              width: '100%',
              height: 52,
              borderRadius: 16,
              border: '1px solid #ECECF0',
              background: '#FFFFFF',
              color: INK,
              fontSize: 16,
              fontWeight: 650,
              display: 'flex',
              alignItems: 'center',
              padding: '0 16px',
              gap: 12,
              cursor: 'pointer',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
            <span>Rename collection</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false)
              setDeleteModalOpen(true)
            }}
            style={{
              width: '100%',
              height: 52,
              borderRadius: 16,
              border: 0,
              background: '#FDECEA',
              color: DANGER_RED,
              fontSize: 16,
              fontWeight: 650,
              display: 'flex',
              alignItems: 'center',
              padding: '0 16px',
              gap: 12,
              cursor: 'pointer',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
            <span>Delete collection</span>
          </button>
        </div>
      </BottomSheet>

      {/* Rename Collection Modal */}
      <BottomSheet open={renameModalOpen} onClose={() => setRenameModalOpen(false)} title="Rename collection">
        <form onSubmit={handleRenameSubmit} style={{ padding: '8px 16px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <input
            type="text"
            value={renameTitle}
            onChange={(e) => setRenameTitle(e.target.value)}
            placeholder="Collection name"
            autoFocus
            style={{
              width: '100%',
              height: 48,
              borderRadius: 14,
              border: '1px solid #D8D8DE',
              background: '#FFFFFF',
              padding: '0 14px',
              fontSize: 16,
              color: INK,
              boxSizing: 'border-box',
              outline: 'none',
            }}
          />
          <button
            type="submit"
            disabled={!renameTitle.trim() || savingAction}
            style={{
              width: '100%',
              height: 50,
              borderRadius: 14,
              border: 0,
              background: renameTitle.trim() && !savingAction ? BLUE : '#C7C7CC',
              color: '#FFFFFF',
              fontSize: 16,
              fontWeight: 700,
              cursor: renameTitle.trim() && !savingAction ? 'pointer' : 'default',
            }}
          >
            {savingAction ? 'Saving…' : 'Save'}
          </button>
        </form>
      </BottomSheet>

      {/* Confirm Delete Collection Modal */}
      <ConfirmDeleteModal
        isOpen={deleteModalOpen}
        title={`Delete "${collectionDetail?.title || 'Collection'}"?`}
        itemName={collectionDetail?.title}
        count={1}
        onConfirm={handleDeleteCollection}
        onCancel={() => setDeleteModalOpen(false)}
      />
    </motion.div>
  )
}
