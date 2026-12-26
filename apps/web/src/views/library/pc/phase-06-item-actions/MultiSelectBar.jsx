import './item-actions.css'

export function MultiSelectCardBadge({ selected }) {
  if (!selected) return null
  return (
    <span className="lb-pc-p6-card-badge" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </span>
  )
}

export default function MultiSelectBar({
  visible,
  selectedCount = 0,
  isAllSelected = false,
  onSelectAll,
  onCancel,
  onCollect,
  onTag,
  onShare,
  onDelete,
}) {
  if (!visible) return null

  return (
    <>
      <div className="lb-pc-p6-select-bar" role="region" aria-label="Selection controls">
        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--accent-ink, #7aa9fa)' }}>
          {selectedCount} selected
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" className="lb-pc-p6-btn" style={{ height: 30 }} onClick={onSelectAll}>
          {isAllSelected ? 'Deselect all' : 'Select all'}
        </button>
        <button type="button" className="lb-pc-p6-btn is-ghost" style={{ height: 30 }} onClick={onCancel}>
          Cancel
        </button>
      </div>

      <div className="lb-pc-p6-pill-bar" role="toolbar" aria-label="Bulk actions">
        {onCollect && (
          <button type="button" className="lb-pc-p6-pill-btn" disabled={selectedCount === 0} onClick={onCollect}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3l9 5-9 5-9-5z" />
              <path d="M3 13l9 5 9-5" />
            </svg>
            Collect
          </button>
        )}

        {onTag && (
          <button type="button" className="lb-pc-p6-pill-btn" disabled={selectedCount === 0} onClick={onTag}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 4h8l8 8-8 8-8-8z" />
              <path d="M8 8h.01" />
            </svg>
            Tag
          </button>
        )}

        {onShare && (
          <button type="button" className="lb-pc-p6-pill-btn" disabled={selectedCount === 0} onClick={onShare}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 15V4M8 8l4-4 4 4M5 12v7h14v-7" />
            </svg>
            Share
          </button>
        )}

        {onDelete && (
          <button type="button" className="lb-pc-p6-pill-btn is-danger" disabled={selectedCount === 0} onClick={onDelete}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
            </svg>
            Delete
          </button>
        )}
      </div>
    </>
  )
}

