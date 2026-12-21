import { memo, useMemo, useState, useRef, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ListRowCard, SectionLabel, Skeleton, getCardDescription } from '../libraryUi.jsx'
import { LibraryThumbnail } from '../../thumbnailLoader.jsx'
import {
  INK,
  MUTED,
  LINE,
  BLUE,
  DEEP_BLUE,
  BLUE_SOFT,
  KIND_META,
  canonicalKind,
  statusLabelFor,
  CARD_SHADOW,
} from './tokens.js'

/* Jump back in colored cards palette (Page 2) */
const JUMP_COLORS = {
  recipe: '#C2561A',
  movie: '#1E2A4F',
  note: '#3157C8',
  video: '#2B3040',
  game: '#0C4A54',
  book: '#6D4C41',
  podcast: '#5C2D91',
  product: '#1A237E',
  article: '#4C5A8A',
  default: '#2B3040',
}

/* Page 16: Empty Library state matching empty_library.html */
export function EmptyLibraryState({ onSaveFirst, connectionNotice, onOpenPairing, onOpenSettings }) {
  return (
    <div style={{ padding: '0 0 40px', boxSizing: 'border-box' }}>
      {connectionNotice && (
        <div
          style={{
            margin: '8px 0 18px',
            padding: '14px 16px',
            borderRadius: 18,
            background: '#FFF8E6',
            border: '1px solid rgba(180, 83, 9, 0.22)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 700, color: '#92400E' }}>
            {connectionNotice.title}
          </div>
          <div style={{ fontSize: 13, lineHeight: '18px', color: '#78350F' }}>
            {connectionNotice.body}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {onOpenPairing && (
              <button
                type="button"
                onClick={onOpenPairing}
                style={{
                  height: 36,
                  padding: '0 14px',
                  borderRadius: 10,
                  border: 0,
                  background: BLUE,
                  color: '#FFFFFF',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {connectionNotice.primaryLabel || 'Pair with PC'}
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                style={{
                  height: 36,
                  padding: '0 14px',
                  borderRadius: 10,
                  border: '1px solid rgba(180, 83, 9, 0.35)',
                  background: '#FFFFFF',
                  color: '#78350F',
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                Google Drive &amp; Sync
              </button>
            )}
          </div>
        </div>
      )}
      {/* Visual illustration stack */}
      <div style={{ position: 'relative', width: 200, height: 150, margin: '34px auto 0' }}>
        <div
          style={{
            position: 'absolute',
            left: 14,
            top: 18,
            width: 120,
            height: 104,
            borderRadius: 22,
            background: '#D6E4FB',
            transform: 'rotate(-8deg)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            right: 14,
            top: 18,
            width: 120,
            height: 104,
            borderRadius: 22,
            background: '#E5E5EA',
            transform: 'rotate(7deg)',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: 40,
            top: 0,
            width: 120,
            height: 120,
            borderRadius: 26,
            background: '#FFFFFF',
            boxShadow: '0 8px 24px rgba(0,0,0,.10)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 26,
              background: '#0B5FD9',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </div>
        </div>
      </div>

      {/* Headline & description */}
      <div style={{ textAlign: 'center', padding: '0 24px' }}>
        <h2 style={{ margin: '20px 0 0', fontSize: 24, fontWeight: 800, letterSpacing: '-0.025em', color: INK }}>
          Nothing saved yet
        </h2>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '25px', color: MUTED }}>
          Save links, videos, recipes, movies and notes. Everything lands here, sorted and searchable.
        </p>
      </div>

      {/* Primary button */}
      <div style={{ margin: '24px 0 0' }}>
        <button
          type="button"
          onClick={onSaveFirst}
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
          Save your first link
        </button>
      </div>

      {/* Ways to save section */}
      <h3
        style={{
          margin: '28px 4px 10px',
          fontSize: 13,
          fontWeight: 700,
          letterSpacing: '.06em',
          textTransform: 'uppercase',
          color: MUTED,
        }}
      >
        Ways to save
      </h3>

      <div
        style={{
          padding: '0 14px',
          borderRadius: 22,
          background: '#FFFFFF',
          boxShadow: CARD_SHADOW,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 60, borderBottom: `1px solid ${LINE}` }}>
          <span
            style={{
              width: 36,
              height: 36,
              borderRadius: 11,
              background: BLUE_SOFT,
              color: DEEP_BLUE,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flex: 'none',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
            </svg>
          </span>
          <span style={{ flex: 1, fontSize: 16, fontWeight: 600, color: INK }}>Share from any app</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 60 }}>
          <span
            style={{
              width: 36,
              height: 36,
              borderRadius: 11,
              background: BLUE_SOFT,
              color: DEEP_BLUE,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flex: 'none',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
          </span>
          <span style={{ flex: 1, fontSize: 16, fontWeight: 600, color: INK }}>Paste a link</span>
        </div>
      </div>
    </div>
  )
}

/* Jump back in colored card matching Main.dc.html */
export const JumpBackInCard = memo(function JumpBackInCard({ item, onClick }) {
  const kind = canonicalKind(item.kind)
  const meta = KIND_META[kind] || KIND_META.recipe
  const bg = JUMP_COLORS[kind] || JUMP_COLORS.default
  const progressText = item.progress_text || statusLabelFor(kind, item.progress)
  const description = getCardDescription(item)

  // Progress detail subtext (e.g. "2 of 6 ingredients", "Rated 3 of 5", "1 of 4 done", "Stopped at 04:12")
  const detailText = useMemo(() => {
    if (item.subtitle) return item.subtitle
    if (kind === 'recipe') {
      const ing = item.ingredient_count || (Array.isArray(item.ingredients) ? item.ingredients.length : 6)
      return `2 of ${ing} ingredients`
    }
    if (kind === 'movie') {
      return item.rating ? `Rated ${item.rating} of 5` : 'Watchlist'
    }
    if (kind === 'note' && Array.isArray(item.checklist) && item.checklist.length > 0) {
      const done = item.checklist.filter((c) => c.checked).length
      return `${done} of ${item.checklist.length} done`
    }
    if (kind === 'video') {
      return item.resume_time ? `Stopped at ${item.resume_time}` : progressText
    }
    return progressText
  }, [item, kind, progressText])

  return (
    <div
      className="lb-jump-card"
      onClick={() => onClick(item)}
      style={{
        flex: 'none',
        width: 300,
        height: 146,
        boxSizing: 'border-box',
        padding: '16px 18px',
        borderRadius: 24,
        background: bg,
        color: '#FFFFFF',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        cursor: 'pointer',
        position: 'relative',
        overflow: 'hidden',
        boxShadow: 'none',
        scrollSnapAlign: 'start',
        touchAction: 'pan-x pan-y',
      }}
    >
      {/* Background Media Thumbnail with screen blend + top mask so bottom stays clean */}
      <LibraryThumbnail
        item={item}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          zIndex: 0,
          opacity: 0.28,
          mixBlendMode: 'screen',
          WebkitMaskImage: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.5) 45%, rgba(0,0,0,0) 75%)',
          maskImage: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.5) 45%, rgba(0,0,0,0) 75%)',
          pointerEvents: 'none',
        }}
      />

      {/* Top Metadata & Titles */}
      <div style={{ position: 'relative', zIndex: 2 }}>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', opacity: 0.95, display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>{meta.label}</span>
          <span>·</span>
          <span>{progressText}</span>
        </div>
        <div style={{ fontSize: 18, lineHeight: '23px', fontWeight: 700, letterSpacing: '-0.01em', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {item.title || 'Untitled save'}
        </div>
        {description && (
          <div style={{ fontSize: 13, lineHeight: '18px', color: 'rgba(255,255,255,.90)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 3 }}>
            {description}
          </div>
        )}
      </div>

      {/* Bottom Progress & Resume Button */}
      <div style={{ position: 'relative', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
        <span style={{ fontSize: 13.5, fontWeight: 600, opacity: 0.95, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {detailText}
        </span>
        <span
          style={{
            height: 30,
            padding: '0 14px',
            borderRadius: 15,
            background: 'rgba(255,255,255,.24)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,.3)',
            fontSize: 13.5,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            flex: 'none',
            cursor: 'pointer',
          }}
        >
          Resume
        </span>
      </div>
    </div>
  )
})

export default function LibraryListView({
  items = [],
  resumeItems = [],
  jumpItems = [],
  loading = false,
  activeFilter = 'all',
  statusFilter = 'all',
  onFilterChange,
  onStatusFilterChange,
  onSeeAllInProgress,
  onResetFilters,
  onRefresh,
  selectMode = false,
  selectedIds = new Set(),
  onToggleSelect,
  onSelectItem,
  onOpenItem,
  onStartSelect,
  onCreateClick,
  onOpenCreate,
  onOpenActions,
  connectionNotice,
  onOpenPairing,
  onOpenSettings,
}) {
  const realResume = resumeItems.length ? resumeItems : jumpItems
  const handleItemClick = onSelectItem || onOpenItem
  const handleCreate = onCreateClick || onOpenCreate

  // Pull-To-Refresh State with Direction Lock & Horizontal Scroll Protection
  const [pullY, setPullY] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [activeJumpIndex, setActiveJumpIndex] = useState(0)
  const touchTrackRef = useRef(null)

  const handleTouchStart = (e) => {
    // If inside horizontal scroller, never pull
    if (e.target.closest('[data-horizontal-scroll], .jump-carousel, .lb-jump-row, .lb-jump-card, [style*="overflow-x"], [style*="overflowX"]')) {
      touchTrackRef.current = null
      return
    }

    const atTop = (window.scrollY || document.documentElement.scrollTop || 0) <= 4
    if (!atTop) {
      touchTrackRef.current = null
      return
    }

    touchTrackRef.current = {
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      locked: null, // 'horizontal' | 'vertical' | 'ignored'
    }
  }

  const handleTouchMove = (e) => {
    if (!touchTrackRef.current || refreshing) return
    const currentX = e.touches[0].clientX
    const currentY = e.touches[0].clientY
    const diffX = currentX - touchTrackRef.current.startX
    const diffY = currentY - touchTrackRef.current.startY

    // Direction lock once moved > 6px
    if (touchTrackRef.current.locked === null) {
      const absX = Math.abs(diffX)
      const absY = Math.abs(diffY)
      if (absX > 6 || absY > 6) {
        if (absX >= absY) {
          // Horizontal swipe detected - lock out pull to refresh!
          touchTrackRef.current.locked = 'horizontal'
          setPullY(0)
          return
        }
        if (diffY > 0) {
          touchTrackRef.current.locked = 'vertical'
        } else {
          touchTrackRef.current.locked = 'ignored'
          setPullY(0)
          return
        }
      } else {
        return
      }
    }

    if (touchTrackRef.current.locked === 'vertical' && diffY > 0) {
      setPullY(Math.min(diffY * 0.45, 75))
    }
  }

  const handleTouchEnd = async () => {
    const track = touchTrackRef.current
    touchTrackRef.current = null
    if (track && track.locked === 'vertical' && pullY > 48 && onRefresh && !refreshing) {
      setRefreshing(true)
      setPullY(48)
      try {
        await onRefresh()
      } finally {
        setTimeout(() => {
          setRefreshing(false)
          setPullY(0)
        }, 350)
      }
    } else {
      setPullY(0)
    }
  }

  // Progressive batch rendering to boost scroll and render performance
  const BATCH_SIZE = 30
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE)
  const [loadingMore, setLoadingMore] = useState(false)
  const sentinelRef = useRef(null)

  useEffect(() => {
    setVisibleCount(BATCH_SIZE)
  }, [items.length, activeFilter])

  const hasMore = visibleCount < items.length
  const displayedItems = useMemo(() => {
    if (items.length <= BATCH_SIZE) return items
    return items.slice(0, visibleCount)
  }, [items, visibleCount])

  const handleLoadMore = useCallback(() => {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    setTimeout(() => {
      setVisibleCount((prev) => Math.min(items.length, prev + BATCH_SIZE))
      setLoadingMore(false)
    }, 120)
  }, [loadingMore, hasMore, items.length])

  useEffect(() => {
    if (!sentinelRef.current || !hasMore) return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          handleLoadMore()
        }
      },
      { rootMargin: '300px' }
    )
    observer.observe(sentinelRef.current)
    return () => observer.disconnect()
  }, [handleLoadMore, hasMore])

  /* Exact calendar-day date grouping (Today, Yesterday, or exact calendar day e.g. "Thu, Dec 4") */
  const groupedSections = useMemo(() => {
    if (!displayedItems.length) return []

    const toLocalDateKey = (dt) =>
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
    const now = new Date()
    const todayStr = toLocalDateKey(now)
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    const yestStr = toLocalDateKey(yesterday)

    const dayGroups = new Map()

    for (const item of displayedItems) {
      const rawDate = item.consumed_on || item.saved_at || item.created_at || ''
      const str = String(rawDate || '').trim()
      const ymdMatch = str.match(/^(\d{4}-\d{2}-\d{2})/)
      let dayKey = ymdMatch ? ymdMatch[1] : ''
      if (!dayKey && str) {
        const parsed = new Date(str)
        if (!Number.isNaN(parsed.getTime())) dayKey = toLocalDateKey(parsed)
      }
      if (!dayKey) dayKey = '0000-00-00'

      if (!dayGroups.has(dayKey)) {
        let title = 'Earlier'
        if (dayKey === todayStr) {
          const [yy, mm, dd] = dayKey.split('-').map(Number)
          const d = new Date(yy, mm - 1, dd)
          title = `Today · ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
        } else if (dayKey === yestStr) {
          const [yy, mm, dd] = dayKey.split('-').map(Number)
          const d = new Date(yy, mm - 1, dd)
          title = `Yesterday · ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
          const [yy, mm, dd] = dayKey.split('-').map(Number)
          const d = new Date(yy, mm - 1, dd)
          const isSameYear = yy === now.getFullYear()
          title = d.toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: isSameYear ? undefined : 'numeric',
          })
        }
        dayGroups.set(dayKey, { title, dayKey, items: [] })
      }
      dayGroups.get(dayKey).items.push(item)
    }

    return Array.from(dayGroups.values())
      .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
      .map(({ title, items: groupItems }) => ({ title, items: groupItems }))
  }, [displayedItems])

  if (loading && items.length === 0) {
    return (
      <div style={{ padding: '8px 0', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Skeleton height={40} radius={20} />
        <Skeleton height={88} radius={22} />
        <Skeleton height={88} radius={22} />
        <Skeleton height={88} radius={22} />
        <Skeleton height={88} radius={22} />
      </div>
    )
  }

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      style={{ padding: '0 0 24px', boxSizing: 'border-box' }}
    >
      {/* Pull-To-Refresh Indicator */}
      {(pullY > 0 || refreshing) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: pullY,
            overflow: 'hidden',
            transition: touchTrackRef.current ? 'none' : 'height 0.25s ease',
            color: BLUE,
            fontSize: 13,
            fontWeight: 600,
            gap: 8,
          }}
        >
          <svg
            style={{
              transform: `rotate(${refreshing ? 0 : Math.min(pullY * 6, 360)}deg)`,
              animation: refreshing ? 'spin 0.8s linear infinite' : 'none',
            }}
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <path d="M21 12a9 9 0 1 1-6.219-8.56" />
          </svg>
          <span>{refreshing ? 'Updating saves…' : pullY > 48 ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      {/* Empty State when no items exist */}
      {items.length === 0 && !loading && (
        activeFilter !== 'all' || statusFilter !== 'all' ? (() => {
          const kindLabel = KIND_META[activeFilter]?.plural || (activeFilter !== 'all' ? `${activeFilter} saves` : '')
          const statusTitleMap = {
            in_progress: 'Nothing in progress yet',
            planned: 'Nothing planned yet',
            favorites: 'No favorites yet',
            unopened: 'Everything has been opened',
            wishlist: 'Nothing on your wishlist yet',
            want_to_go: 'No saved places to visit yet',
            completed: 'Nothing completed yet',
            visited: 'No visited places yet',
          }
          const heading = activeFilter !== 'all'
            ? `No ${kindLabel.toLowerCase()} saved yet`
            : (statusTitleMap[statusFilter] || 'No matching saves')
          const subtitle = activeFilter !== 'all'
            ? `Saves tagged or detected as ${kindLabel.toLowerCase()} will appear here.`
            : statusFilter === 'in_progress'
            ? 'Items you start watching, reading, or cooking will show up here so you can jump back in.'
            : 'Try clearing this filter to view all of your saved items.'
          return (
            <div style={{ textAlign: 'center', padding: '44px 16px' }}>
              <div style={{ fontSize: 38, marginBottom: 12 }}>🔍</div>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: INK }}>{heading}</h3>
              <p style={{ margin: '8px auto 18px', fontSize: 14, lineHeight: '20px', color: MUTED, maxWidth: 280 }}>{subtitle}</p>
              <button
                type="button"
                onClick={() => {
                  if (onResetFilters) {
                    onResetFilters()
                  } else {
                    onFilterChange?.('all')
                    onStatusFilterChange?.('all')
                  }
                }}
                style={{
                  padding: '10px 20px',
                  borderRadius: 14,
                  border: 0,
                  background: BLUE,
                  color: '#FFFFFF',
                  fontSize: 14,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                Show all saves
              </button>
            </div>
          )
        })() : (
          <EmptyLibraryState
            onSaveFirst={handleCreate}
            connectionNotice={connectionNotice}
            onOpenPairing={onOpenPairing}
            onOpenSettings={onOpenSettings}
          />
        )
      )}

      {/* Section: Jump back in matching Main.dc.html - full bleed across phone screen */}
      {items.length > 0 && realResume && realResume.length > 0 && statusFilter !== 'in_progress' && (
        <div style={{ margin: '0 -16px 14px', width: 'calc(100% + 32px)', boxSizing: 'border-box' }}>
          <div
            style={{
              padding: '0 16px',
              margin: '6px 0 10px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
            }}
          >
            <h2
              style={{
                margin: 0,
                fontSize: 13,
                fontWeight: 700,
                letterSpacing: '.07em',
                textTransform: 'uppercase',
                color: MUTED,
              }}
            >
              Jump back in
            </h2>
            <button
              type="button"
              onClick={() => {
                if (onSeeAllInProgress) {
                  onSeeAllInProgress()
                } else {
                  onStatusFilterChange?.('in_progress')
                }
              }}
              style={{
                height: 36,
                padding: 0,
                border: 0,
                background: 'transparent',
                color: DEEP_BLUE,
                fontSize: 15,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              See all {realResume.length}
            </button>
          </div>

          <div
            data-horizontal-scroll="true"
            className="jump-carousel lb-jump-row"
            onScroll={(e) => {
              const idx = Math.round(e.currentTarget.scrollLeft / 312)
              setActiveJumpIndex(Math.max(0, Math.min(idx, realResume.length - 1)))
            }}
            style={{
              display: 'flex',
              gap: 12,
              overflowX: 'auto',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-x pan-y',
              scrollSnapType: 'x proximity',
              scrollPadding: '0 16px',
              padding: '0 16px 8px',
              scrollbarWidth: 'none',
              width: '100%',
              boxSizing: 'border-box',
            }}
          >
            {realResume.map((item) => (
              <JumpBackInCard key={item.id} item={item} onClick={() => handleItemClick?.(item)} />
            ))}
          </div>

          {/* Dots Indicator */}
          {realResume.length > 1 && (
            <div style={{ marginTop: 6, display: 'flex', justifyContent: 'center', gap: 6 }}>
              {realResume.slice(0, 6).map((_, i) => (
                <span
                  key={i}
                  style={{
                    width: i === activeJumpIndex ? 18 : 7,
                    height: 7,
                    borderRadius: 4,
                    background: i === activeJumpIndex ? INK : '#C7C7CC',
                    transition: 'width 0.25s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.25s ease',
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Date timeline sections matching Main.dc.html */}
      {groupedSections.map((sec) => (
        <div key={sec.title} style={{ marginBottom: 24 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              margin: '26px 4px 10px',
            }}
          >
            <h2
              style={{
                margin: 0,
                fontSize: 13,
                fontWeight: 700,
                letterSpacing: '.07em',
                textTransform: 'uppercase',
                color: MUTED,
              }}
            >
              {sec.title}
            </h2>
            <span style={{ fontSize: 14, color: MUTED }}>
              {sec.items.length} saved
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {sec.items.map((item) => {
              const isSelected = selectedIds.has(item.id)
              return (
                <ListRowCard
                  key={item.id}
                  item={item}
                  selected={isSelected}
                  multiSelect={selectMode}
                  onSelectToggle={() => onToggleSelect?.(item.id)}
                  onClick={() => handleItemClick?.(item)}
                  onLongPress={() => onStartSelect?.(item.id)}
                />
              )
            })}
          </div>
        </div>
      ))}

      {/* Sentinel & Progressive Load More */}
      {hasMore && (
        <div ref={sentinelRef} style={{ padding: '16px 0 28px', textAlign: 'center' }}>
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={loadingMore}
            style={{
              padding: '10px 24px',
              borderRadius: 20,
              border: '1px solid rgba(118, 118, 128, 0.2)',
              background: 'rgba(255, 255, 255, 0.92)',
              color: INK,
              fontSize: 14,
              fontWeight: 650,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)',
            }}
          >
            {loadingMore ? (
              <>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ animation: 'spin 0.8s linear infinite' }}>
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
                <span>Loading more saves…</span>
              </>
            ) : (
              <span>Load more saves ({items.length - visibleCount} remaining)</span>
            )}
          </button>
        </div>
      )}
    </div>
  )
}
