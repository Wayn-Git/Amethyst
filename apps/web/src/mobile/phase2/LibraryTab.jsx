import { useId, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Bookmark,
  ChevronDown,
  FolderPlus,
  Gamepad2,
  Heart,
  Inbox,
  LayoutGrid,
  LayoutList,
  Play,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { M_SPRING_PILL } from '../motionTokens.js'
import { EmptyStateCard, StatusBanner } from '../phase5/StatePrimitives.jsx'

const TYPE_FILTERS = [
  { id: 'all', label: 'All types' },
  { id: 'video', label: 'Videos' },
  { id: 'game', label: 'Games' },
  { id: 'note', label: 'Notes' },
]

function CollectionIcon({ name }) {
  if (name === 'heart') return <Heart size={17} strokeWidth={2} />
  if (name === 'inbox') return <Inbox size={17} strokeWidth={2} />
  if (name === 'bookmark') return <Bookmark size={17} strokeWidth={2} />
  return <Sparkles size={17} strokeWidth={2} />
}

function LibraryMotionTabs({ subTab, savedCountTotal, collectionsLength, onChange }) {
  const pillId = useId()
  return (
    <div className="m2-seg" role="tablist" aria-label="Library sections">
      {[
        { id: 'saved', label: 'Saved', count: savedCountTotal },
        { id: 'collections', label: 'Collections', count: collectionsLength },
      ].map((tab) => {
        const active = subTab === tab.id
        return (
          <AppButton
            key={tab.id}
            variant="plain"
            role="tab"
            aria-selected={active}
            className={`m2-seg-btn has-motion-pill${active ? ' is-active' : ''}`}
            onClick={() => onChange(tab.id)}
          >
            {active ? (
              <motion.span layoutId={pillId} className="m2-seg-active-bg" aria-hidden="true" transition={M_SPRING_PILL} />
            ) : null}
            <span className="m2-seg-label">
              <span>{tab.label}</span>
              <span className="m2-seg-count">{tab.count}</span>
            </span>
          </AppButton>
        )
      })}
    </div>
  )
}

function LibraryViewModeToggle({ viewMode, onChange }) {
  const pillId = useId()
  return (
    <div className="m2-seg" style={{ padding: 3, borderRadius: 14 }}>
      {[
        { id: 'list', label: 'List view', Icon: LayoutList },
        { id: 'grid', label: 'Grid view', Icon: LayoutGrid },
      ].map(({ id, label, Icon }) => {
        const active = viewMode === id
        return (
          <AppButton
            key={id}
            variant="plain"
            aria-label={label}
            aria-pressed={active}
            className={`m2-seg-btn has-motion-pill${active ? ' is-active' : ''}`}
            style={{ width: 40, minHeight: 34, padding: 0, color: active ? '#0A5FE0' : '#5B6270' }}
            onClick={() => onChange(id)}
          >
            {active ? (
              <motion.span layoutId={pillId} className="m2-seg-active-bg" aria-hidden="true" transition={M_SPRING_PILL} />
            ) : null}
            <span className="m2-seg-label">
              <Icon size={17} strokeWidth={2} />
            </span>
          </AppButton>
        )
      })}
    </div>
  )
}

export default function LibraryTab({
  state,
  networkOnline = true,
  defaultView = 'list',
  onOpenSearch,
  onOpenItem,
  onOpenNewCollection,
  onOpenLibrarySettings,
  onChangeDefaultView,
  onToast,
}) {
  const [subTab, setSubTab] = useState('saved') // 'saved' | 'collections'
  const [typeFilter, setTypeFilter] = useState('all')
  const [viewMode, setViewMode] = useState(defaultView) // 'list' | 'grid'
  const [activeCollectionId, setActiveCollectionId] = useState(null)

  const { libraryItems, collections, savedCountTotal, syncedLabel } = state

  const jumpItems = useMemo(
    () => libraryItems.filter((item) => item.jumpBackIn),
    [libraryItems]
  )

  const filteredItems = useMemo(() => {
    return libraryItems.filter((item) => {
      if (item.jumpBackIn) return false
      if (typeFilter !== 'all' && item.type !== typeFilter) return false
      if (activeCollectionId && !(item.collections || []).includes(activeCollectionId)) return false
      return true
    })
  }, [libraryItems, typeFilter, activeCollectionId])

  const groupedByDay = useMemo(() => {
    const groups = new Map()
    for (const item of filteredItems) {
      const key = item.dayGroup || 'RECENT'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(item)
    }
    return Array.from(groups.entries())
  }, [filteredItems])

  const cycleTypeFilter = () => {
    const idx = TYPE_FILTERS.findIndex((f) => f.id === typeFilter)
    const next = TYPE_FILTERS[(idx + 1) % TYPE_FILTERS.length]
    setTypeFilter(next.id)
  }

  const activeFilterLabel = TYPE_FILTERS.find((f) => f.id === typeFilter)?.label || 'All types'
  const activeColObj = collections.find((c) => c.id === activeCollectionId)

  return (
    <div className="m2-sky m2-sky--library" data-screen="library">
      <header className="m2-header m2-header--library">
        <div className="m2-header-text m2-header-text--lg">
          <h1>Library</h1>
          <p>
            <RefreshCw size={12} strokeWidth={2.2} aria-hidden="true" />
            <span>{syncedLabel}</span>
          </p>
        </div>
        <AppButton variant="plain" className="m2-icon-btn" aria-label="Search" onClick={onOpenSearch}>
          <Search size={19} strokeWidth={2} />
        </AppButton>
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="Filter"
          onClick={() => {
            setSubTab('saved')
            cycleTypeFilter()
          }}
        >
          <SlidersHorizontal size={19} strokeWidth={2} />
        </AppButton>
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="Settings"
          onClick={() => (onOpenLibrarySettings ? onOpenLibrarySettings() : onToast?.('Library settings'))}
        >
          <Settings size={19} strokeWidth={2} />
        </AppButton>
      </header>

      <main className="m2-scroll m2-scroll--sheet">
        {!networkOnline && (
          <StatusBanner
            tone="warning"
            icon="offline"
            title="You’re offline"
            body="Saves are kept and sync later."
            actionLabel="Retry"
            onAction={() => onToast?.('Waiting for network connection')}
          />
        )}
        <LibraryMotionTabs
          subTab={subTab}
          savedCountTotal={savedCountTotal}
          collectionsLength={collections.length}
          onChange={setSubTab}
        />

        {subTab === 'saved' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <AppButton
                variant="plain"
                className="m2-pill-btn m2-pill-btn--light"
                style={{ borderRadius: 13 }}
                onClick={cycleTypeFilter}
              >
                <span>{activeColObj ? activeColObj.name : activeFilterLabel}</span>
                <ChevronDown size={15} strokeWidth={2.2} />
              </AppButton>

              <LibraryViewModeToggle
                viewMode={viewMode}
                onChange={(nextMode) => {
                  setViewMode(nextMode)
                  onChangeDefaultView?.(nextMode)
                }}
              />
            </div>

            {activeCollectionId && (
              <div className="m2-status-card" style={{ padding: '10px 14px' }}>
                <span style={{ flex: 1 }}>
                  <b>Filtering: {activeColObj?.name}</b>
                </span>
                <AppButton variant="plain" className="m2-row-action" onClick={() => setActiveCollectionId(null)}>
                  Clear
                </AppButton>
              </div>
            )}

            {typeFilter === 'all' && !activeCollectionId && jumpItems.length > 0 && (
              <>
                <div className="m2-section-caps">
                  <span>JUMP BACK IN</span>
                  <span style={{ color: '#0A5FE0', letterSpacing: 0 }}>See all {jumpItems.length}</span>
                </div>
                <div className="m2-lib-rail">
                  {jumpItems.map((item) => (
                    <AppButton
                      key={item.id}
                      variant="plain"
                      className={`m2-jump-card m2-jump-card--${item.bannerTone === 'slate' ? 'slate' : 'blue'}`}
                      onClick={() => onOpenItem(item.id)}
                    >
                      <span className="m2-jump-kicker">{item.badge}</span>
                      <h3>{item.title}</h3>
                      <span className="m2-jump-meta">{item.subtitle}</span>
                      <div className="m2-jump-foot">
                        <span style={{ opacity: 0.85 }}>{item.dateLabel}</span>
                        <span style={{ padding: '4px 10px', borderRadius: 12, background: 'rgba(255,255,255,0.18)' }}>
                          Resume
                        </span>
                      </div>
                    </AppButton>
                  ))}
                </div>
              </>
            )}

            {groupedByDay.length === 0 ? (
              libraryItems.length === 0 ? (
                <EmptyStateCard
                  tone="info"
                  icon="book"
                  title="Library is empty"
                  body="Share a link to Amethyst to save it."
                  primaryLabel="New collection"
                  onPrimary={onOpenNewCollection}
                  secondaryLabel="Search"
                  onSecondary={onOpenSearch}
                />
              ) : (
                <EmptyStateCard
                  tone="info"
                  icon="search"
                  title="No results"
                  body="Try clearing the active filter to see your saved items."
                  primaryLabel="Clear filter"
                  onPrimary={() => {
                    setTypeFilter('all')
                    setActiveCollectionId(null)
                  }}
                />
              )
            ) : (
              groupedByDay.map(([dayLabel, items]) => (
                <section key={dayLabel} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="m2-section-caps">
                    <span>{dayLabel}</span>
                    <span style={{ letterSpacing: 0 }}>{items.length} saved</span>
                  </div>

                  <div className={viewMode === 'grid' ? 'm2-col-grid' : ''} style={viewMode === 'list' ? { display: 'flex', flexDirection: 'column', gap: 10 } : undefined}>
                    {items.map((item) => (
                      <AppButton
                        key={item.id}
                        variant="plain"
                        className={`m2-lib-item-card${viewMode === 'grid' ? ' m2-lib-item-card--grid' : ''}`}
                        onClick={() => onOpenItem(item.id)}
                      >
                        <div
                          className="m2-lib-thumb"
                          style={{ background: item.thumbGradient || 'linear-gradient(135deg, #0D2F6E, #3B82F6)' }}
                        >
                          <span style={{ position: 'absolute', top: 8, right: 8, opacity: 0.85 }}>
                            {item.type === 'video' ? <Play size={14} fill="currentColor" /> : item.type === 'game' ? <Gamepad2 size={14} /> : <StickyNote size={14} />}
                          </span>
                          <span className="m2-lib-pill">{item.badge}</span>
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <b style={{ fontSize: 14, fontWeight: 600, display: 'block', color: '#111318' }}>
                            {item.title}
                          </b>
                          <span style={{ fontSize: 12, color: '#5B6270', display: 'block', marginTop: 2 }}>
                            {item.subtitle}
                          </span>
                          {viewMode === 'list' && (
                            <p style={{ fontSize: 12, color: '#3D4450', marginTop: 4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                              {item.snippet}
                            </p>
                          )}
                          <div className="m2-lib-tags">
                            {(item.tags || []).map((tag) => (
                              <span key={tag} className="m2-tag-chip">#{tag}</span>
                            ))}
                          </div>
                        </div>
                      </AppButton>
                    ))}
                  </div>
                </section>
              ))
            )}
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <AppButton variant="plain" className="m2-new-col-btn" onClick={onOpenNewCollection}>
              <FolderPlus size={18} strokeWidth={2} />
              <span>New collection</span>
            </AppButton>

            <div className="m2-col-grid">
              {collections.map((col) => (
                <AppButton
                  key={col.id}
                  variant="plain"
                  className="m2-col-card"
                  onClick={() => {
                    setActiveCollectionId(col.id)
                    setSubTab('saved')
                  }}
                >
                  <span className="m2-col-badge" style={{ background: col.color || '#0A5FE0' }}>
                    <CollectionIcon name={col.icon} />
                  </span>
                  <div style={{ marginTop: 'auto' }}>
                    <b style={{ fontSize: 14, fontWeight: 600, display: 'block', color: '#111318' }}>
                      {col.name}
                    </b>
                    <span style={{ fontSize: 12, color: '#5B6270' }}>
                      {col.count} {col.count === 1 ? 'save' : 'saves'}
                    </span>
                  </div>
                </AppButton>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

