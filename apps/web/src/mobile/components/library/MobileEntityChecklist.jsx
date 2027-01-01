import { useMemo } from 'react'
import { INK, BLUE, BLUE_SOFT } from './tokens.js'
import { RealLinkIcon, getLinkPlatform } from '../../linkIcons.jsx'

function parseExtra(item) {
  if (!item) return {}
  if (typeof item.extra_data === 'string') {
    try {
      const p = JSON.parse(item.extra_data)
      return p && typeof p === 'object' ? p : {}
    } catch {
      return {}
    }
  }
  return item.extra_data && typeof item.extra_data === 'object' ? item.extra_data : {}
}

export default function MobileEntityChecklist({
  item,
  onUpdate,
  onNavigateToEntity,
  showToast,
}) {
  const extra = useMemo(() => parseExtra(item), [item])
  const overviewBlock = item?.overview_block || extra?.overview_block || null
  const items = Array.isArray(overviewBlock?.items) ? overviewBlock.items : []

  if (overviewBlock?.type !== 'entity_checklist' || items.length < 2) {
    return null
  }

  const doneCount = items.filter((it) => Boolean(it?.checked)).length
  const listTitle = overviewBlock.list_title || 'Saved Checklist'
  const fallbackKind = overviewBlock.list_kind || 'movie'

  const handleToggleCheck = async (targetEntry, idx, e) => {
    e?.stopPropagation()
    const nextChecked = !targetEntry?.checked
    const nextItems = items.map((entry, i) => {
      const matches = (targetEntry?.id && entry.id === targetEntry.id) || i === idx
      return matches ? { ...entry, checked: nextChecked } : entry
    })
    const nextBlock = { ...overviewBlock, items: nextItems }
    const nextExtra = { ...extra, overview_block: nextBlock }
    try {
      await onUpdate?.(item.id, { extra_data: nextExtra, overview_block: nextBlock })
      showToast?.(nextChecked ? 'Marked as done' : 'Marked as to do')
    } catch {
      showToast?.('Could not update checklist', 'error')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 4 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 2px', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
          {listTitle}
        </h2>
        <span style={{ fontSize: 13, color: '#636366', fontWeight: 600, flex: 'none' }}>
          {doneCount}/{items.length} done
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {items.map((entry, idx) => {
          const entryKind = String(entry.kind || fallbackKind).toLowerCase()
          const checked = Boolean(entry.checked)
          const metaParts = [
            entryKind.charAt(0).toUpperCase() + entryKind.slice(1),
            entry.subtitle,
            entry.rating,
          ].filter(Boolean)

          return (
            <div
              key={entry.id || `${entry.title}-${idx}`}
              className="libi-card"
              onClick={() => {
                if (onNavigateToEntity) {
                  onNavigateToEntity({
                    ...entry,
                    kind: entryKind,
                    poster: entry.poster || entry.entity_data?.poster || null,
                    entity: {
                      title: entry.title,
                      category: entryKind,
                      poster: entry.poster || entry.entity_data?.poster || null,
                      ...(entry.entity_data || {}),
                    },
                  })
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 18,
                background: '#FFFFFF',
                border: '1px solid rgba(0,0,0,0.06)',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                cursor: 'pointer',
                minWidth: 0,
                opacity: checked ? 0.68 : 1,
              }}
            >
              <button
                type="button"
                aria-label={checked ? `Unmark ${entry.title}` : `Mark ${entry.title} done`}
                onClick={(e) => handleToggleCheck(entry, idx, e)}
                style={{
                  flex: 'none',
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  border: checked ? `2px solid ${BLUE}` : '2px solid #C7C7CC',
                  background: checked ? BLUE : 'transparent',
                  color: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                  cursor: 'pointer',
                }}
              >
                {checked && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </button>

              <div
                style={{
                  flex: 'none',
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  overflow: 'hidden',
                  background: getLinkPlatform(entry.url || entry.entity_data?.url || '', entryKind).iconBg || BLUE_SOFT,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                }}
              >
                {entry.poster ? (
                  <img
                    src={entry.poster}
                    alt={entry.title}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    onError={(e) => {
                      e.currentTarget.style.display = 'none'
                    }}
                  />
                ) : (
                  <RealLinkIcon
                    url={entry.url || entry.entity_data?.url || ''}
                    explicitType={entryKind}
                    size={22}
                  />
                )}
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 700,
                    color: INK,
                    textDecoration: checked ? 'line-through' : 'none',
                    letterSpacing: '-0.01em',
                  }}
                  className="libi-clip"
                >
                  {entry.title}
                </div>
                {metaParts.length > 0 && (
                  <div style={{ fontSize: 12, color: '#636366', marginTop: 2 }} className="libi-clip">
                    {metaParts.join(' · ')}
                  </div>
                )}
                {entry.note && (
                  <div style={{ fontSize: 12, color: '#8E8E93', marginTop: 2 }} className="libi-clip">
                    {entry.note}
                  </div>
                )}
              </div>

              <div style={{ flex: 'none', color: '#8E8E93', display: 'flex', alignItems: 'center' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

