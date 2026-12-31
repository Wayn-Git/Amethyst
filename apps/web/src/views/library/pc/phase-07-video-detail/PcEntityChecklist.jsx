import React, { useMemo, useState } from 'react'
import { api } from '../../../../api.js'
import { PcIcon, PcLinkFavicon, normalizeExtraData } from './PcDetailPrimitives.jsx'
import { getLinkPlatform } from '../../../../mobile/linkIcons.jsx'

const KIND_ICON_MAP = {
  movie: 'film',
  book: 'book',
  game: 'game',
  product: 'file',
  place: 'link',
}

const KIND_PLURAL_LABELS = {
  movie: 'Movies',
  book: 'Books',
  game: 'Games',
  product: 'Products',
  place: 'Places',
}

export default function PcEntityChecklist({
  item,
  overviewBlock,
  onPatchItem,
  onOpenEntityItem,
  toast,
}) {
  const [filterMode, setFilterMode] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [failedThumbs, setFailedThumbs] = useState(() => new Set())
  const [savingIdMap, setSavingIdMap] = useState({})

  const items = useMemo(() => (
    Array.isArray(overviewBlock?.items) ? overviewBlock.items : []
  ), [overviewBlock?.items])

  if (overviewBlock?.type !== 'entity_checklist' || items.length < 2) {
    return null
  }

  const checkedCount = items.filter((it) => Boolean(it?.checked)).length
  const trimmedQuery = searchQuery.trim().toLowerCase()
  const visibleItems = items.filter((it) => {
    if (filterMode === 'todo' && it?.checked) return false
    if (trimmedQuery) {
      const hay = `${it?.title || ''} ${it?.subtitle || ''} ${it?.note || ''}`.toLowerCase()
      return hay.includes(trimmedQuery)
    }
    return true
  })

  const listKind = String(overviewBlock?.list_kind || items[0]?.kind || '').toLowerCase()
  const heading = overviewBlock?.list_title || (
    KIND_PLURAL_LABELS[listKind]
      ? `${KIND_PLURAL_LABELS[listKind]} in this post`
      : 'Featured list'
  )

  const persistItems = async (nextItems) => {
    const rawExtra = normalizeExtraData(item)
    const nextExtra = {
      ...rawExtra,
      overview_block: {
        ...overviewBlock,
        items: nextItems,
      },
    }
    await onPatchItem?.({ extra_data: nextExtra })
  }

  const handleToggleChecked = async (entry, idx) => {
    const targetId = entry.id || `${entry.title}-${idx}`
    const nextItems = items.map((it, i) => {
      const match = (it.id && it.id === entry.id) || i === idx
      return match ? { ...it, checked: !it.checked } : it
    })
    await persistItems(nextItems)
    if (savingIdMap[targetId] === 'error') {
      setSavingIdMap((prev) => ({ ...prev, [targetId]: null }))
    }
  }

  const handleSaveEntry = async (entry, idx, e) => {
    e?.stopPropagation?.()
    const key = entry.id || `${entry.title}-${idx}`
    if (entry.saved_item_id || savingIdMap[key] === 'saving' || savingIdMap[key] === 'saved') return

    setSavingIdMap((prev) => ({ ...prev, [key]: 'saving' }))
    try {
      const created = await api.addLibraryItem({
        title: entry.title,
        url: entry.url || undefined,
        kind: String(entry.kind || 'article').toLowerCase(),
        notes: entry.note || undefined,
        entity: entry.entity_data && Object.keys(entry.entity_data).length > 0 ? entry.entity_data : undefined,
        thumbnail_url: entry.poster || entry.entity_data?.poster || entry.entity_data?.cover || undefined,
      })
      const savedId = created?.id || created?.item?.id || true
      setSavingIdMap((prev) => ({ ...prev, [key]: 'saved' }))
      const nextItems = items.map((it, i) => {
        const match = (it.id && it.id === entry.id) || i === idx
        return match ? { ...it, saved_item_id: savedId } : it
      })
      await persistItems(nextItems)
      toast?.(`Saved "${entry.title}" to Library`, 'ok')
    } catch (err) {
      setSavingIdMap((prev) => ({ ...prev, [key]: 'error' }))
      toast?.(err?.message || 'Could not save item', 'bad')
    }
  }

  return (
    <div className="pc-section">
      <div className="pc-section-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 className="pc-section-title">{heading}</h2>
          <span className="pc-badge pc-mono" style={{ fontSize: 11 }}>
            {checkedCount} / {items.length}
          </span>
        </div>
        {items.length >= 5 && (
          <div className="pc-checklist-filter" style={{ alignItems: 'center', gap: 6 }}>
            {items.length >= 20 && (
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${items.length} items…`}
                aria-label={`Search ${heading}`}
                style={{
                  height: 26,
                  width: 170,
                  padding: '0 10px',
                  borderRadius: 8,
                  border: '1px solid var(--pc-line)',
                  background: 'var(--pc-paper)',
                  color: 'var(--pc-ink)',
                  fontSize: 12,
                  outline: 'none',
                }}
              />
            )}
            <button
              type="button"
              className={filterMode === 'all' ? 'pc-btn s' : 'pc-btn g'}
              style={{ height: 26, padding: '0 10px', fontSize: 12 }}
              onClick={() => setFilterMode('all')}
            >
              All
            </button>
            <button
              type="button"
              className={filterMode === 'todo' ? 'pc-btn s' : 'pc-btn g'}
              style={{ height: 26, padding: '0 10px', fontSize: 12 }}
              onClick={() => setFilterMode('todo')}
            >
              To do
            </button>
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gap: 8 }}>
        {visibleItems.map((entry, idx) => {
          const origIdx = items.indexOf(entry)
          const rowIdx = origIdx >= 0 ? origIdx : idx
          const key = entry.id || `${entry.title}-${rowIdx}`
          const kind = String(entry.kind || 'note').toLowerCase()
          const isChecked = Boolean(entry.checked)
          const isSaved = Boolean(entry.saved_item_id) || savingIdMap[key] === 'saved'
          const isSaving = savingIdMap[key] === 'saving'
          const thumb = entry.poster || entry.entity_data?.poster || entry.entity_data?.cover || ''

          return (
            <div
              key={key}
              className={`pc-checklist-row ${isChecked ? 'is-checked' : ''}`}
              onClick={() => onOpenEntityItem?.(entry)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpenEntityItem?.(entry)
                }
              }}
            >
              <button
                type="button"
                aria-label={isChecked ? `Uncheck ${entry.title}` : `Check ${entry.title}`}
                aria-pressed={isChecked}
                className={`pc-checklist-box ${isChecked ? 'checked' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  handleToggleChecked(entry, rowIdx)
                }}
              >
                {isChecked && <PcIcon name="check" size={13} />}
              </button>

              <div
                className={`pc-checklist-thumb ${kind === 'movie' || kind === 'book' ? 'portrait' : ''}`}
                style={!thumb || failedThumbs.has(thumb) ? {
                  background: getLinkPlatform(entry?.url || entry?.entity_data?.actions?.[0]?.url || '', kind, entry.title).iconBg || 'var(--pc-surf2)',
                  borderRadius: 11,
                } : undefined}
              >
                {thumb && !failedThumbs.has(thumb) ? (
                  <img
                    src={thumb}
                    alt={entry.title}
                    loading="lazy"
                    onError={() => {
                      setFailedThumbs((prev) => {
                        const next = new Set(prev)
                        next.add(thumb)
                        return next
                      })
                    }}
                  />
                ) : (
                  <PcLinkFavicon
                    url={entry?.url || entry?.entity_data?.actions?.[0]?.url || ''}
                    title={entry.title}
                    explicitType={kind}
                    subtitle={entry.subtitle || ''}
                    size={22}
                  />
                )}
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute2)' }}>
                    #{entry.rank || rowIdx + 1}
                  </span>
                  <span className="pc-clamp1 pc-checklist-title">{entry.title}</span>
                  {entry.rating && (
                    <span className="pc-badge warn" style={{ height: 20, fontSize: 11, padding: '0 6px' }}>
                      ★ {entry.rating}
                    </span>
                  )}
                </div>
                {(entry.subtitle || entry.note) && (
                  <div className="pc-clamp1" style={{ fontSize: 12.5, color: 'var(--pc-mute)', marginTop: 2 }}>
                    {[entry.subtitle, entry.note].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
                {isSaved ? (
                  <span
                    className="pc-btn g"
                    style={{ color: 'var(--pc-ok)', cursor: 'default', height: 30, padding: '0 8px' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <PcIcon name="check" size={14} />
                    Saved
                  </span>
                ) : (
                  <button
                    type="button"
                    className="pc-btn s"
                    style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                    disabled={isSaving}
                    onClick={(e) => handleSaveEntry(entry, rowIdx, e)}
                  >
                    <PcIcon name="plus" size={13} />
                    {isSaving ? 'Saving…' : 'Save'}
                  </button>
                )}
                <button
                  type="button"
                  className="pc-btn t"
                  style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpenEntityItem?.(entry)
                  }}
                >
                  Open
                </button>
              </div>
            </div>
          )
        })}
        {visibleItems.length === 0 && (
          <div className="pc-card-compact" style={{ fontSize: 13, color: 'var(--pc-mute)', textAlign: 'center' }}>
            All items checked off.
          </div>
        )}
      </div>
    </div>
  )
}

