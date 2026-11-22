import { useState, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { SectionLabel, Skeleton, BottomSheet } from '../libraryUi.jsx'
import { INK, MUTED, BLUE, BLUE_SOFT, DEEP_BLUE, CARD_SHADOW, LINE, KIND_COLORS } from './tokens.js'
import { api, appendAuthToken } from '../../../api.js'
import { useItemThumbnail } from '../../thumbnailLoader.jsx'

/* Page 18: Empty collections state */
export function EmptyCollectionsState({ onNewCollection }) {
  return (
    <div style={{ padding: '0 16px 40px', boxSizing: 'border-box' }}>
      <div style={{ position: 'relative', width: 180, height: 120, margin: '40px auto 0' }}>
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 14,
            width: 104,
            height: 92,
            borderRadius: 20,
            background: '#D6E4FB',
            transform: 'rotate(-6deg)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            right: 0,
            top: 14,
            width: 104,
            height: 92,
            borderRadius: 20,
            background: '#E5E5EA',
            transform: 'rotate(6deg)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: 38,
            top: 0,
            width: 104,
            height: 104,
            borderRadius: 24,
            background: '#FFFFFF',
            boxShadow: '0 8px 24px rgba(0,0,0,.10)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: DEEP_BLUE,
          }}
        >
          <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
          </svg>
        </div>
      </div>

      <div style={{ textAlign: 'center', padding: '0 24px' }}>
        <h2 style={{ margin: '20px 0 0', fontSize: 24, fontWeight: 800, letterSpacing: '-0.025em', color: INK }}>
          Group your saves
        </h2>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '25px', color: MUTED }}>
          Collections keep related saves together, like a trip, a project or a watch list.
        </p>
      </div>

      <div style={{ margin: '24px 0 0' }}>
        <button
          type="button"
          onClick={onNewCollection}
          style={{
            width: '100%',
            height: 52,
            borderRadius: 14,
            border: 0,
            background: BLUE,
            color: '#FFFFFF',
            fontSize: 17,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          New collection
        </button>
      </div>
    </div>
  )
}

function SingleThumb({ item }) {
  const thumbFromHook = useItemThumbnail(item)
  const [imgError, setImgError] = useState(false)

  if (item?.status === 'enriching' || item?.status === 'processing') {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: 'linear-gradient(90deg, #E2E8F0 0%, #CBD5E1 50%, #E2E8F0 100%)',
          backgroundSize: '200% 100%',
          animation: 'shimmer 1.5s infinite',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span style={{ width: 14, height: 14, borderRadius: '50%', border: '2px solid #0A55C4', borderTopColor: 'transparent', animation: 'spin 0.8s linear infinite' }} />
      </div>
    )
  }

  const directThumb = useMemo(() => {
    if (!item) return null
    if (typeof item.thumbnail_url === 'string' && item.thumbnail_url) {
      return appendAuthToken(item.thumbnail_url)
    }
    if (typeof item.thumbnail === 'string' && item.thumbnail) {
      return appendAuthToken(item.thumbnail)
    }
    if (item.id) {
      try {
        const u = api?.thumbnailUrl?.(item.id)
        if (u) return u
      } catch {}
      return appendAuthToken(`/api/library/${item.id}/thumbnail`)
    }
    return null
  }, [item?.id, item?.thumbnail_url, item?.thumbnail])

  const src = !imgError ? (thumbFromHook || directThumb) : null

  if (src) {
    return (
      <img
        src={src}
        alt=""
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        loading="lazy"
        onError={() => setImgError(true)}
      />
    )
  }
  const bg = (item?.kind && KIND_COLORS[item.kind]) || '#2B3040'
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: bg,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#FFFFFF',
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: '0.04em',
      }}
    >
      {(item?.kind || 'SAVE').slice(0, 3).toUpperCase()}
    </div>
  )
}

/* 2x2 Mosaic Thumbnail Cover with authenticated 4-tier thumbnail loader */
export function CollectionCover({ collection, items = [], allItems = [] }) {
  // Find all items belonging to this collection
  const resolvedItems = useMemo(() => {
    // 1. Direct items array if provided and non-empty
    if (Array.isArray(items) && items.length > 0) return items

    // 2. Filter from allItems using collection id or title
    if (collection && Array.isArray(allItems) && allItems.length > 0) {
      const cId = collection.id
      const cTitle = (collection.title || '').trim().toLowerCase()
      const found = allItems.filter((it) => {
        if (it.collection_details?.some((c) => c.id === cId || (c.title && c.title.toLowerCase() === cTitle))) return true
        if (it.collections?.some((t) => typeof t === 'string' && t.toLowerCase() === cTitle)) return true
        if (typeof it.collection === 'string' && it.collection.toLowerCase() === cTitle) return true
        return false
      })
      if (found.length > 0) return found
    }

    // 3. Fallback to sample_thumbnails from backend list schema
    if (collection?.sample_thumbnails?.length > 0) {
      return collection.sample_thumbnails.map((st) => ({
        id: st.item_id,
        thumbnail_url: st.thumbnail_url,
        url: st.url,
      }))
    }

    if (collection?.cover_item_id) {
      return [{ id: collection.cover_item_id, thumbnail_url: collection.thumbnail_url }]
    }

    return []
  }, [collection, items, allItems])

  if (resolvedItems.length >= 2) {
    const slots = [
      resolvedItems[0],
      resolvedItems[1],
      resolvedItems[2] || null,
      resolvedItems[3] || null,
    ]
    return (
      <div
        style={{
          width: '100%',
          aspectRatio: '1 / 1',
          borderRadius: 18,
          overflow: 'hidden',
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gridTemplateRows: '1fr 1fr',
          gap: 2,
          background: '#E5E5EA',
        }}
      >
        {slots.map((it, idx) => (
          <div key={it?.id || idx} style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative', background: '#DCDCE2' }}>
            {it ? (
              <SingleThumb item={it} />
            ) : (
              <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8E8E93' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity={0.35}>
                  <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <polyline points="21 15 16 10 5 21" />
                </svg>
              </div>
            )}
          </div>
        ))}
      </div>
    )
  }

  if (resolvedItems.length === 1) {
    return (
      <div style={{ width: '100%', aspectRatio: '1 / 1', borderRadius: 18, overflow: 'hidden', position: 'relative', background: '#2B3040' }}>
        <SingleThumb item={resolvedItems[0]} />
      </div>
    )
  }

  return (
    <div
      style={{
        width: '100%',
        aspectRatio: '1 / 1',
        borderRadius: 18,
        background: '#E4EDFC',
        color: DEEP_BLUE,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
      </svg>
    </div>
  )
}

export default function LibraryCollectionsView({
  collections = [],
  items = [],
  loading = false,
  onSelectCollection,
  onOpenCollection,
  onSelectSmartGroup,
  onOpenSmartGroup,
  onNewCollection,
  onCreateCollection,
  onOpenItem,
  onOpenActions,
  showToast,
}) {
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [creating, setCreating] = useState(false)

  const handleOpenCol = onSelectCollection || onOpenCollection
  const handleSmartGroup = onSelectSmartGroup || onOpenSmartGroup

  const safeCollections = Array.isArray(collections)
    ? collections
    : Array.isArray(collections?.lists)
    ? collections.lists
    : []

  const handleTriggerNewCol = () => {
    setNewTitle('')
    setCreateModalOpen(true)
  }

  const handleCreateSubmit = async (e) => {
    e?.preventDefault()
    const clean = newTitle.trim()
    if (!clean || creating) return
    setCreating(true)
    try {
      if (onCreateCollection) {
        await onCreateCollection(clean)
      } else {
        const res = await api.createLibraryList({ title: clean })
        if (res?.id) {
          showToast?.(`Created "${clean}"`, 'success')
          handleOpenCol?.({ id: res.id, title: clean, item_count: 0 })
        }
      }
      setCreateModalOpen(false)
      setNewTitle('')
    } catch (err) {
      showToast?.(`Could not create collection: ${err.message}`, 'error')
    } finally {
      setCreating(false)
    }
  }

  if (loading && safeCollections.length === 0) {
    return (
      <div style={{ padding: '16px', display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 14 }}>
        <Skeleton height={180} radius={22} />
        <Skeleton height={180} radius={22} />
      </div>
    )
  }

  if (!loading && safeCollections.length === 0) {
    return (
      <>
        <EmptyCollectionsState onNewCollection={handleTriggerNewCol} />
        <BottomSheet open={createModalOpen} onClose={() => setCreateModalOpen(false)} title="New collection">
          <form onSubmit={handleCreateSubmit} style={{ padding: '8px 16px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: MUTED, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '.06em' }}>
                Collection Name
              </label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Design Inspiration, Trip to Japan…"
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
            </div>
            <button
              type="submit"
              disabled={!newTitle.trim() || creating}
              style={{
                width: '100%',
                height: 50,
                borderRadius: 14,
                border: 0,
                background: newTitle.trim() && !creating ? BLUE : '#C7C7CC',
                color: '#FFFFFF',
                fontSize: 16,
                fontWeight: 700,
                cursor: newTitle.trim() && !creating ? 'pointer' : 'default',
              }}
            >
              {creating ? 'Creating…' : 'Create Collection'}
            </button>
          </form>
        </BottomSheet>
      </>
    )
  }

  return (
    <div style={{ padding: '0 16px 20px', boxSizing: 'border-box' }}>
      {/* Dashed "New collection" button */}
      <motion.button
        type="button"
        whileTap={{ scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 450, damping: 28 }}
        onClick={handleTriggerNewCol}
        style={{
          width: '100%',
          height: 56,
          borderRadius: 16,
          border: `1.5px dashed ${BLUE}`,
          background: BLUE_SOFT,
          color: DEEP_BLUE,
          fontSize: 16,
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          cursor: 'pointer',
          marginTop: 10,
          marginBottom: 20,
        }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span>New collection</span>
      </motion.button>

      {/* Two-Column Collections Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 14,
          marginBottom: 28,
          width: '100%',
          boxSizing: 'border-box',
        }}
      >
        {safeCollections.map((col) => {
          const matchedCount = (items || []).filter((it) => {
            if (it.collection_details?.some((c) => c.id === col.id || (c.title && c.title.toLowerCase() === (col.title || '').toLowerCase()))) return true
            if (it.collections?.some((t) => typeof t === 'string' && t.toLowerCase() === (col.title || '').toLowerCase())) return true
            if (typeof it.collection === 'string' && it.collection.toLowerCase() === (col.title || '').toLowerCase()) return true
            return false
          }).length
          const displayCount = Math.max(col.item_count ?? 0, col.items?.length ?? 0, matchedCount)

          return (
            <motion.div
              key={col.id}
              whileTap={{ scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 450, damping: 28 }}
              onClick={() => handleOpenCol?.(col)}
              style={{
                padding: 12,
                borderRadius: 22,
                background: '#FFFFFF',
                boxShadow: CARD_SHADOW,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                willChange: 'transform',
                transform: 'translateZ(0)',
                minWidth: 0,
                width: '100%',
                boxSizing: 'border-box',
              }}
            >
              <div style={{ position: 'relative', width: '100%', minWidth: 0 }}>
                <CollectionCover collection={col} items={col.items || []} allItems={items} />
                {(col.is_favorite || col.favorite) && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 8,
                      right: 8,
                      width: 26,
                      height: 26,
                      borderRadius: 13,
                      background: 'rgba(255,255,255,0.92)',
                      boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#FF9500',
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="#FF9500" stroke="#FF9500" strokeWidth="1">
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                    </svg>
                  </div>
                )}
              </div>
              <div style={{ minWidth: 0, width: '100%' }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: INK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {col.title || 'Untitled collection'}
                </div>
                <div style={{ fontSize: 13, color: MUTED }}>
                  {displayCount} {displayCount === 1 ? 'save' : 'saves'}
                </div>
              </div>
            </motion.div>
          )
        })}
      </div>

      {/* Smart Groups (Page 7) */}
      <div style={{ marginBottom: 28 }}>
        <SectionLabel text="Smart groups" style={{ margin: '14px 4px 10px' }} />
        <div style={{ borderRadius: 22, background: '#FFFFFF', boxShadow: CARD_SHADOW, overflow: 'hidden' }}>
          {[
            { id: 'favorites', label: 'Favorites', icon: '★', color: '#F5A524' },
            { id: 'wishlist', label: 'Wishlist and watchlist', icon: '🔖', color: '#0A55C4' },
            { id: 'unopened', label: 'Not opened yet', icon: '⏱', color: '#636366' },
          ].map((sg, i, arr) => (
            <motion.button
              key={sg.id}
              type="button"
              whileTap={{ scale: 0.985, backgroundColor: 'rgba(0,0,0,0.03)' }}
              transition={{ type: 'spring', stiffness: 450, damping: 30 }}
              onClick={() => handleSmartGroup?.(sg.id)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                minHeight: 56,
                padding: '0 16px',
                border: 0,
                borderBottom: i === arr.length - 1 ? 'none' : `1px solid ${LINE}`,
                background: 'transparent',
                color: INK,
                fontSize: 16,
                fontWeight: 600,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ fontSize: 18, color: sg.color }}>{sg.icon}</span>
              <span style={{ flex: 1 }}>{sg.label}</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 18l6-6-6-6" />
              </svg>
            </motion.button>
          ))}
        </div>
      </div>

      {/* Create Collection BottomSheet */}
      <BottomSheet open={createModalOpen} onClose={() => setCreateModalOpen(false)} title="New collection">
        <form onSubmit={handleCreateSubmit} style={{ padding: '8px 16px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: MUTED, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '.06em' }}>
              Collection Name
            </label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Design Inspiration, Trip to Japan…"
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
          </div>
          <button
            type="submit"
            disabled={!newTitle.trim() || creating}
            style={{
              width: '100%',
              height: 50,
              borderRadius: 14,
              border: 0,
              background: newTitle.trim() && !creating ? BLUE : '#C7C7CC',
              color: '#FFFFFF',
              fontSize: 16,
              fontWeight: 700,
              cursor: newTitle.trim() && !creating ? 'pointer' : 'default',
            }}
          >
            {creating ? 'Creating…' : 'Create Collection'}
          </button>
        </form>
      </BottomSheet>
    </div>
  )
}
