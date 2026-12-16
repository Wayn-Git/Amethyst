import React, { useMemo, useState } from 'react'
import { api } from '../../../../api.js'
import LibraryGrid from '../../LibraryGrid.jsx'
import { PcIcon } from '../phase-00-shell-and-library-list/PcIcons.jsx'
import PcLibraryFilterBar from '../phase-00-shell-and-library-list/PcLibraryFilterBar.jsx'
import './phase-02.css'

export default function PcCollectionDetailView({
  list,
  detail,
  order = 'desc',
  kindCounts = {},
  totalCount = 0,
  cardActionProps = {},
  onToggleOrder,
  onBack,
  onSelectItem,
  onAddToCollection,
  onOpenFilter,
  onAutoCluster,
  onOpenMerge,
  onOpenManageLists,
  onRefresh,
  onDeleted,
  toast,
}) {
  const [activeType, setActiveType] = useState('all')
  const [renaming, setRenaming] = useState(false)
  const [draftTitle, setDraftTitle] = useState(list?.title || '')
  const [busy, setBusy] = useState(false)

  const rawItems = useMemo(
    () => (Array.isArray(detail?.items) ? detail.items : []),
    [detail?.items]
  )

  const collectionKindCounts = useMemo(() => {
    const map = {}
    for (const it of rawItems) {
      const k = String(it.kind || '').toLowerCase()
      if (k) map[k] = (map[k] || 0) + 1
    }
    return Object.keys(map).length > 0 ? map : kindCounts
  }, [rawItems, kindCounts])

  const memberItems = useMemo(() => {
    const filtered =
      activeType === 'all'
        ? rawItems
        : rawItems.filter((it) => String(it.kind || '').toLowerCase() === activeType)
    if (order === 'asc') return [...filtered].reverse()
    return filtered
  }, [rawItems, activeType, order])

  const handleRename = async (e) => {
    e.preventDefault()
    const clean = draftTitle.trim()
    if (!clean || !list?.id || busy) return
    setBusy(true)
    try {
      await api.updateLibraryList(list.id, { title: clean })
      setRenaming(false)
      await onRefresh?.()
      toast?.('Collection renamed', 'success')
    } catch (err) {
      toast?.(`Could not rename collection: ${err.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!list?.id || busy) return
    setBusy(true)
    try {
      await api.deleteLibraryList(list.id)
      toast?.('Collection deleted', 'success')
      await onDeleted?.()
    } catch (err) {
      toast?.(`Could not delete collection: ${err.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PcLibraryFilterBar
        activeType={activeType}
        totalCount={rawItems.length || totalCount}
        kindCounts={collectionKindCounts}
        order={order}
        hasActiveFilter={activeType !== 'all'}
        onSelectType={setActiveType}
        onToggleOrder={onToggleOrder}
        onOpenFilter={onOpenFilter}
        onAutoCluster={onAutoCluster}
        onOpenMerge={onOpenMerge}
        onOpenManageLists={onOpenManageLists}
      />

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginTop: 14,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="pc-lib-btn"
            onClick={onBack}
          >
            <PcIcon name="arrow-left" size={14} />
            <span>All collections</span>
          </button>

          {renaming ? (
            <form onSubmit={handleRename} style={{ display: 'flex', gap: 6 }}>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                autoFocus
                style={{
                  height: 34,
                  padding: '0 10px',
                  borderRadius: 8,
                  border: '1px solid var(--blue)',
                  background: 'var(--surf2)',
                  color: 'var(--ink)',
                  fontSize: 13,
                  fontWeight: 600,
                }}
              />
              <button type="submit" className="pc-lib-btn pc-lib-btn--primary" disabled={busy}>
                Save
              </button>
              <button
                type="button"
                className="pc-lib-btn"
                onClick={() => setRenaming(false)}
              >
                Cancel
              </button>
            </form>
          ) : null}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {!list?.is_smart ? (
            <>
              <button
                type="button"
                className="pc-lib-btn"
                onClick={() => {
                  setDraftTitle(list?.title || '')
                  setRenaming(true)
                }}
              >
                Rename
              </button>
              <button
                type="button"
                className="pc-lib-btn pc-lib-btn--danger"
                onClick={handleDelete}
                disabled={busy}
              >
                Delete
              </button>
            </>
          ) : null}
        </div>
      </div>

      {memberItems.length === 0 ? (
        <div className="pc-lib-empty-hero">
          <div className="pc-lib-empty-icon">
            <PcIcon name="folder" size={30} strokeWidth={1.6} />
          </div>
          <h2 className="pc-lib-empty-title">No saves in {list?.title}</h2>
          <p className="pc-lib-empty-desc">
            Add saves to this collection from any item card or detail view.
          </p>
        </div>
      ) : (
        <div style={{ marginTop: 22 }}>
          <LibraryGrid
            items={memberItems}
            order={order}
            total={memberItems.length}
            showing={memberItems.length}
            totalShowing={memberItems.length}
            {...cardActionProps}
            onSelect={onSelectItem}
          />
        </div>
      )}
    </div>
  )
}

