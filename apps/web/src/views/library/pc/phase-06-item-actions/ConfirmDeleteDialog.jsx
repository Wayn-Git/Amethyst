import { useEffect } from 'react'
import './item-actions.css'

export default function ConfirmDeleteDialog({
  open,
  itemName,
  linkCount = 0,
  count = 1,
  onConfirm,
  onCancel,
  onArchive,
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!open) return null

  const title = count > 1 ? `Delete ${count} saves?` : 'Delete this save?'
  const linksNote = count === 1 && linkCount > 0 ? ` and its ${linkCount} ${linkCount === 1 ? 'link' : 'links'}` : ''
  const body =
    count > 1
      ? `${count} items will be removed from your Library. This can’t be undone.`
      : `“${itemName || 'This item'}”${linksNote} will be removed from your Library. This can’t be undone.`

  return (
    <div
      className="lb-pc-p6-backdrop-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel?.()
      }}
    >
      <div className="lb-pc-p6-dialog" role="alertdialog" aria-modal="true" aria-label={title}>
        <div style={{ textAlign: 'center' }}>
          <span className="lb-pc-p6-trash-badge" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
            </svg>
          </span>
          <h1 style={{ margin: '16px 0 0', fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em' }}>
            {title}
          </h1>
          <p style={{ margin: '8px 0 0', fontSize: 13.5, lineHeight: '20px', color: 'var(--ink-2, #9a9aa0)' }}>
            {body}
          </p>
        </div>

        <div style={{ display: 'grid', gap: 8, marginTop: 22 }}>
          <button type="button" className="lb-pc-p6-btn is-danger" style={{ height: 40, fontSize: 14 }} onClick={onConfirm}>
            Delete
          </button>
          <button type="button" className="lb-pc-p6-btn" style={{ height: 40, fontSize: 14 }} onClick={onCancel}>
            Cancel
          </button>
          {onArchive && (
            <button
              type="button"
              className="lb-pc-p6-btn is-ghost"
              style={{ height: 36, fontSize: 13, color: 'var(--accent-ink, #7aa9fa)' }}
              onClick={onArchive}
            >
              Archive instead
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

