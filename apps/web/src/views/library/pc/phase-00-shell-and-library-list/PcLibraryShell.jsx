import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, RotateCw, Settings, X } from 'lucide-react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { api } from '../../../../api.js'
import '../pc-shared.css'
import LibraryGrid from '../../LibraryGrid.jsx'
import LibraryListView from '../../LibraryListView.jsx'
import PcLibraryHeader from './PcLibraryHeader.jsx'
import PcLibraryTabs from './PcLibraryTabs.jsx'
import PcLibraryFilterBar from './PcLibraryFilterBar.jsx'
import { PcJumpBackInCard } from './PcLibraryCard.jsx'
import { isItemFavorite } from './PcLibraryHelpers.js'

import PcSearchOverlay from '../phase-01-search-and-empty-states/PcSearchOverlay.jsx'
import PcEmptyLibrary from '../phase-01-search-and-empty-states/PcEmptyLibrary.jsx'
import PcCollectionsView from '../phase-02-collections/PcCollectionsView.jsx'
import PcCollectionDetailView from '../phase-02-collections/PcCollectionDetailView.jsx'
import PcAddToCollectionModal from '../phase-02-collections/PcAddToCollectionModal.jsx'
import PcCreateModal from '../phase-03-create-new-save/PcCreateModal.jsx'

export default function PcLibraryShell({
  items = [],
  visibleItems,
  counts = {},
  tagCounts = {},
  lists = [],
  loaded = false,
  error = null,
  isSyncing = false,
  layout = 'grid',
  order = 'desc',
  total: totalProp,
  hasMore = false,
  onLoadMore,
  busyId = null,
  selectedKinds = [],
  selectedTags = [],
  onLayoutChange,
  onOrderChange,
  onSelectKinds,
  onSelectTags,
  onSelectItem,
  onReindex,
  onEnrich,
  onDelete,
  onTagClick,
  onTogglePin,
  onProgressChange,
  onSaveReminder,
  onClearReminder,
  onReorder,
  onSync,
  onRefresh,
  onRefreshLists,
  onAddResource,
  onAutoCluster,
  onOpenMerge,
  onOpenManageLists,
  onOpenCreateList,
  onOpenFilter,
  onOpenShare,
  onOpenSettings,
  onRetryLoad,
  toast,
}) {
  const [activeTab, setActiveTab] = useState('all')
  const [selectedList, setSelectedList] = useState(null)
  const [listDetail, setListDetail] = useState(null)
  const [resumeItems, setResumeItems] = useState([])
  const [showAllResume, setShowAllResume] = useState(false)

  const [searchOpen, setSearchOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [addToCollectionItem, setAddToCollectionItem] = useState(null)
  const [topicsOpen, setTopicsOpen] = useState(false)
  const [quotaStatus, setQuotaStatus] = useState(null)
  const [dismissedQuotaAt, setDismissedQuotaAt] = useState(null)
  const [retryingQuota, setRetryingQuota] = useState(false)
  const shouldReduceMotion = useReducedMotion()

  const refreshQuotaStatus = useCallback(async () => {
    try {
      const res = await api.libraryKeys?.()
      if (res?.quota) {
        setQuotaStatus(res.quota)
      }
    } catch {
      // Non-critical status check
    }
  }, [])

  useEffect(() => {
    refreshQuotaStatus()
  }, [refreshQuotaStatus, items.length])

  // Load Jump Back In from backend
  useEffect(() => {
    let cancelled = false
    api
      .libraryResume()
      .then((res) => {
        if (cancelled) return
        const next = Array.isArray(res?.items) ? res.items : Array.isArray(res) ? res : []
        setResumeItems(next)
      })
      .catch(() => {
        if (!cancelled) setResumeItems([])
      })
    return () => {
      cancelled = true
    }
  }, [items.length])

  // Load list detail when a list tab is active
  const loadListDetail = useCallback(async (listId) => {
    if (!listId) {
      setListDetail(null)
      return
    }
    try {
      const detail = await api.getLibraryListDetail(listId)
      setListDetail(detail || null)
    } catch {
      setListDetail(null)
    }
  }, [])

  useEffect(() => {
    if (activeTab.startsWith('list:') && selectedList?.id) {
      loadListDetail(selectedList.id)
    } else {
      setListDetail(null)
    }
  }, [activeTab, selectedList?.id, loadListDetail])

  // Keyboard shortcuts Cmd/Ctrl+K or Cmd/Ctrl+/ open Library search
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'k' || e.key === '/')) {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const smartLists = useMemo(
    () => (lists || []).filter((l) => Boolean(l.is_smart)),
    [lists]
  )
  const userLists = useMemo(
    () => (lists || []).filter((l) => !l.is_smart),
    [lists]
  )

  const totalCount = counts?.total ?? counts?.all ?? items.length
  const kindCounts = useMemo(() => {
    if (counts?.by_kind || counts?.kinds) return counts.by_kind || counts.kinds
    if (counts && typeof counts === 'object' && Object.keys(counts).some((k) => k !== 'total' && k !== 'all')) {
      return counts
    }
    const derived = {}
    for (const it of items) {
      const k = String(it?.kind || 'other').toLowerCase()
      derived[k] = (derived[k] || 0) + 1
    }
    return derived
  }, [counts, items])
  const favoritesCount = useMemo(
    () => items.filter((it) => isItemFavorite(it)).length,
    [items]
  )

  const activeType = selectedKinds.length === 1 ? selectedKinds[0] : 'all'

  const handleSelectType = (typeId) => {
    if (typeId === 'all') {
      onSelectKinds?.([])
    } else {
      onSelectKinds?.([typeId])
    }
  }

  const handleSelectTab = (tabKey, listObj = null) => {
    setActiveTab(tabKey)
    setSelectedList(listObj)
  }

  const filteredItems = useMemo(() => {
    const source = visibleItems ?? items
    if (activeTab === 'favorites') {
      return source.filter((it) => isItemFavorite(it))
    }
    if (activeTab === 'reminders') {
      return source.filter((it) => Boolean(it.remind_at || it.reminder_at))
    }
    return source
  }, [items, visibleItems, activeTab])

  const cardActionProps = useMemo(
    () => ({
      busyId,
      onSelect: onSelectItem,
      onReindex,
      onEnrich,
      onDelete,
      onTagClick: (tag) => {
        if (onTagClick) {
          onTagClick(tag)
        } else if (!selectedTags.includes(tag)) {
          onSelectTags?.([...selectedTags, tag])
        }
      },
      onTogglePin,
      onProgressChange,
      onSaveReminder,
      onClearReminder,
      onReorder,
    }),
    [
      busyId,
      onSelectItem,
      onReindex,
      onEnrich,
      onDelete,
      onTagClick,
      selectedTags,
      onSelectTags,
      onTogglePin,
      onProgressChange,
      onSaveReminder,
      onClearReminder,
      onReorder,
    ]
  )

  const visibleResume = showAllResume ? resumeItems : resumeItems.slice(0, 4)

  const headerTitle =
    activeTab === 'collections'
      ? 'Collections'
      : activeTab.startsWith('list:') && selectedList
        ? selectedList.title
        : 'Library'

  const headerCountLabel =
    activeTab === 'collections'
      ? `${userLists.length} ${userLists.length === 1 ? 'collection' : 'collections'}`
      : activeTab.startsWith('list:') && selectedList
        ? `${listDetail?.items?.length ?? selectedList.item_count ?? 0} saves`
        : `${totalCount} ${totalCount === 1 ? 'item' : 'items'}`

  const isGridMode = layout === 'grid'

  return (
    <div className="pc-lib-root">
      <div className="pc-lib-container">
        <PcLibraryHeader
          title={headerTitle}
          countLabel={headerCountLabel}
          layout={isGridMode ? 'grid' : 'timeline'}
          isSyncing={isSyncing}
          isCollectionDetail={activeTab.startsWith('list:') && Boolean(selectedList)}
          onOpenSearch={() => setSearchOpen(true)}
          onToggleLayout={() => onLayoutChange?.(isGridMode ? 'list' : 'grid')}
          onSync={onSync}
          onOpenCreate={() => setCreateOpen(true)}
          onOpenMore={onOpenShare}
          onShare={onOpenShare}
        />

        {quotaStatus?.exhausted && dismissedQuotaAt !== quotaStatus.recorded_at ? (
          <div className="pc-quota-banner" role="alert">
            <div className="pc-quota-banner__left">
              <div className="pc-quota-banner__icon" aria-hidden="true">
                <AlertTriangle size={16} />
              </div>
              <div className="pc-quota-banner__copy">
                <div className="pc-quota-banner__title">
                  AI Enrichment Paused — API Quota Exceeded
                  {quotaStatus.model ? (
                    <span className="pc-lib-mono pc-quota-banner__badge">
                      {quotaStatus.model}
                    </span>
                  ) : null}
                </div>
                <div className="pc-quota-banner__desc">
                  {quotaStatus.message ||
                    'Daily Gemini free-tier quota limit reached (429 RESOURCE_EXHAUSTED). Switch models or update your API key in Settings.'}
                  {quotaStatus.retry_after_seconds > 0
                    ? ` Auto-retry paused for ~${Math.max(1, Math.ceil(quotaStatus.retry_after_seconds / 60))}m.`
                    : ''}
                </div>
              </div>
            </div>
            <div className="pc-quota-banner__actions">
              {onOpenSettings ? (
                <button
                  type="button"
                  className="pc-lib-btn pc-lib-btn--ghost"
                  onClick={onOpenSettings}
                >
                  <Settings size={13} />
                  <span>Settings</span>
                </button>
              ) : null}
              <button
                type="button"
                className="pc-lib-btn pc-lib-btn--primary"
                disabled={retryingQuota}
                onClick={async () => {
                  setRetryingQuota(true)
                  try {
                    await api.sweepLibrary?.(true)
                    await refreshQuotaStatus()
                    onRefresh?.()
                    toast?.('Enrichment sweep retried', 'info')
                  } catch (err) {
                    toast?.(err?.message || 'Retry failed', 'bad')
                    await refreshQuotaStatus()
                  } finally {
                    setRetryingQuota(false)
                  }
                }}
              >
                <RotateCw size={13} />
                <span>{retryingQuota ? 'Retrying…' : 'Retry now'}</span>
              </button>
              <button
                type="button"
                className="pc-lib-icon-btn"
                title="Dismiss notice"
                aria-label="Dismiss quota warning"
                onClick={() => setDismissedQuotaAt(quotaStatus.recorded_at ?? 'dismissed')}
              >
                <X size={14} />
              </button>
            </div>
          </div>
        ) : null}

        <PcLibraryTabs
          activeTab={activeTab}
          totalCount={totalCount}
          favoritesCount={favoritesCount}
          smartLists={smartLists}
          userLists={userLists}
          onSelectTab={handleSelectTab}
          onOpenCollections={() => handleSelectTab('collections')}
          onNewCollection={onOpenCreateList}
        />

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab}
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: shouldReduceMotion ? 0.08 : 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {activeTab === 'collections' ? (
          <PcCollectionsView
            userLists={userLists}
            smartLists={smartLists}
            items={items}
            tagCounts={tagCounts}
            onOpenCollection={(list) => handleSelectTab(`list:${list.id}`, list)}
            onNewCollection={onOpenCreateList}
            cardActionProps={cardActionProps}
            onCreateSuggested={async (title) => {
              try {
                const created = await api.createLibraryList({
                  title,
                  description: '',
                  icon: 'folder',
                  is_smart: false,
                })
                await onRefreshLists?.()
                if (created?.id) {
                  handleSelectTab(`list:${created.id}`, created)
                }
                toast?.(`Created "${title}"`, 'success')
              } catch (err) {
                toast?.(`Failed to create collection: ${err.message}`, 'error')
              }
            }}
            onSelectItem={onSelectItem}
          />
        ) : activeTab.startsWith('list:') && selectedList ? (
          <PcCollectionDetailView
            list={selectedList}
            detail={listDetail}
            order={order}
            kindCounts={kindCounts}
            totalCount={totalCount}
            onToggleOrder={() => onOrderChange?.(order === 'desc' ? 'asc' : 'desc')}
            onBack={() => handleSelectTab('collections')}
            onSelectItem={onSelectItem}
            cardActionProps={cardActionProps}
            onAddToCollection={(item) => setAddToCollectionItem(item)}
            onOpenFilter={onOpenFilter || (() => setSearchOpen(true))}
            onAutoCluster={onAutoCluster}
            onOpenMerge={onOpenMerge}
            onOpenManageLists={onOpenManageLists}
            onRefresh={async () => {
              await loadListDetail(selectedList.id)
              await onRefreshLists?.()
            }}
            onDeleted={async () => {
              await onRefreshLists?.()
              handleSelectTab('collections')
            }}
            toast={toast}
          />
        ) : (
          <>
            <PcLibraryFilterBar
              activeType={activeType}
              totalCount={totalCount}
              kindCounts={kindCounts}
              order={order}
              hasActiveTag={selectedTags.length > 0}
              hasActiveFilter={selectedKinds.length > 0 || selectedTags.length > 0}
              onSelectType={handleSelectType}
              onToggleOrder={() => onOrderChange?.(order === 'desc' ? 'asc' : 'desc')}
              onOpenFilter={onOpenFilter || (() => setSearchOpen(true))}
              onOpenTopics={() => setTopicsOpen((v) => !v)}
              onAutoCluster={onAutoCluster}
              onOpenMerge={onOpenMerge}
              onOpenManageLists={onOpenManageLists}
            />

            {topicsOpen && Object.keys(tagCounts || {}).length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  gap: 6,
                  flexWrap: 'wrap',
                  marginTop: 12,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: 'var(--surf)',
                  border: '1px solid var(--line)',
                }}
              >
                {Object.entries(tagCounts)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 24)
                  .map(([tag, cnt]) => {
                    const active = selectedTags.includes(tag)
                    return (
                      <button
                        key={tag}
                        type="button"
                        className="pc-lib-mono pc-lib-tag-pill"
                        style={
                          active
                            ? { background: 'var(--soft)', color: 'var(--blue-ink)' }
                            : undefined
                        }
                        onClick={() => {
                          if (active) {
                            onSelectTags?.(selectedTags.filter((t) => t !== tag))
                          } else {
                            onSelectTags?.([...selectedTags, tag])
                          }
                        }}
                      >
                        <span style={{ color: 'var(--blue-ink)', marginRight: 2 }}>#</span>
                        {tag}
                        <span style={{ marginLeft: 5, color: 'var(--mute2)' }}>{cnt}</span>
                      </button>
                    )
                  })}
              </div>
            ) : null}

            {error ? (
              <div
                style={{
                  marginTop: 32,
                  padding: 24,
                  borderRadius: 12,
                  background: 'var(--surf)',
                  border: '1px solid var(--line)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 16,
                }}
              >
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>Could not load Library</div>
                  <div style={{ fontSize: 13, color: 'var(--mute)', marginTop: 4 }}>
                    {error}
                  </div>
                </div>
                <button
                  type="button"
                  className="pc-lib-btn pc-lib-btn--primary"
                  onClick={onRetryLoad}
                >
                  Retry
                </button>
              </div>
            ) : !loaded ? (
              <div className="pc-lib-grid-4" style={{ marginTop: 28 }}>
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="pc-lib-card"
                    style={{ height: 240, opacity: 0.45 }}
                  />
                ))}
              </div>
            ) : filteredItems.length === 0 ? (
              <PcEmptyLibrary
                hasFilters={selectedKinds.length > 0 || selectedTags.length > 0 || activeTab !== 'all'}
                isSyncing={isSyncing}
                onClearFilters={() => {
                  onSelectKinds?.([])
                  onSelectTags?.([])
                  setActiveTab('all')
                }}
                onOpenCreate={() => setCreateOpen(true)}
                onSync={onSync}
              />
            ) : (
              <>
                {activeTab === 'all' && visibleResume.length > 0 ? (
                  <section aria-label="Jump back in" style={{ marginBottom: 24 }}>
                    <div
                      style={{
                        margin: '24px 0 14px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <span
                        className="pc-lib-mono"
                        style={{
                          fontSize: 11,
                          letterSpacing: '0.1em',
                          color: 'var(--mute)',
                        }}
                      >
                        JUMP BACK IN
                      </span>
                      {resumeItems.length > 4 ? (
                        <button
                          type="button"
                          className="pc-lib-btn pc-lib-btn--ghost"
                          style={{ height: 26, padding: '0 8px', color: 'var(--blue-ink)' }}
                          onClick={() => setShowAllResume((v) => !v)}
                        >
                          {showAllResume ? 'Show less' : `See all ${resumeItems.length}`}
                        </button>
                      ) : null}
                    </div>
                    <motion.div
                      layout={!shouldReduceMotion}
                      className="pc-lib-grid-4"
                      transition={{ duration: shouldReduceMotion ? 0.05 : 0.2, ease: [0.16, 1, 0.3, 1] }}
                    >
                      <AnimatePresence initial={false}>
                        {visibleResume.map((item) => (
                          <motion.div
                            key={item.id}
                            layout={!shouldReduceMotion}
                            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                            transition={{ duration: shouldReduceMotion ? 0.05 : 0.18 }}
                          >
                            <PcJumpBackInCard
                              item={item}
                              onSelect={onSelectItem}
                            />
                          </motion.div>
                        ))}
                      </AnimatePresence>
                    </motion.div>
                  </section>
                ) : null}

                <div style={{ marginTop: 22 }}>
                  {isGridMode ? (
                    <LibraryGrid
                      items={filteredItems}
                      order={order}
                      total={totalProp ?? totalCount}
                      showing={filteredItems.length}
                      totalShowing={items.length}
                      hasMore={activeTab === 'all' ? hasMore : false}
                      onLoadMore={onLoadMore}
                      {...cardActionProps}
                    />
                  ) : (
                    <LibraryListView
                      items={filteredItems}
                      totalShowing={items.length}
                      hasMore={activeTab === 'all' ? hasMore : false}
                      onLoadMore={onLoadMore}
                      {...cardActionProps}
                    />
                  )}
                </div>
              </>
            )}
          </>
        )}
          </motion.div>
        </AnimatePresence>
      </div>

      <PcSearchOverlay
        open={searchOpen}
        items={items}
        kindCounts={kindCounts}
        cardActionProps={cardActionProps}
        onClose={() => setSearchOpen(false)}
        onSelectItem={(item) => {
          setSearchOpen(false)
          onSelectItem?.(item)
        }}
        onSelectTag={(tag) => {
          setSearchOpen(false)
          if (tag && !selectedTags.includes(tag)) {
            onSelectTags?.([...selectedTags, tag])
          }
        }}
      />

      <PcAddToCollectionModal
        open={Boolean(addToCollectionItem)}
        item={addToCollectionItem}
        onClose={() => setAddToCollectionItem(null)}
        onUpdated={onRefreshLists}
        toast={toast}
      />

      <PcCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onAddResource={onAddResource}
        onSaved={() => {
          setCreateOpen(false)
          onRefresh?.()
        }}
        toast={toast}
      />
    </div>
  )
}
