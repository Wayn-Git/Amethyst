import { useEffect } from 'react'
import { IS_MAC } from '../../../../keys.js'
import './item-actions.css'

const MOD = IS_MAC ? '⌘' : 'Ctrl+'

export default function ItemActionMenu({
  open,
  position,
  item,
  isFavorite = false,
  onClose,
  onShare,
  onAddToCollection,
  onToggleFavorite,
  onEditTags,
  onReEnrich,
  onOpenOriginal,
  onArchive,
  onDelete,
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || !item) return null

  const left = Math.min(Math.max(12, position?.x ?? 400), typeof window !== 'undefined' ? window.innerWidth - 266 : 800)
  const top = Math.min(Math.max(12, position?.y ?? 200), typeof window !== 'undefined' ? window.innerHeight - 340 : 400)

  const run = (fn) => {
    onClose?.()
    fn?.(item)
  }

  const hasTopGroup = Boolean(onShare || onAddToCollection || onToggleFavorite || onEditTags)
  const hasMidGroup = Boolean(onReEnrich || (onOpenOriginal && item.url))
  const hasBottomGroup = Boolean(onArchive || onDelete)

  return (
    <>
      <div className="lb-pc-p6-backdrop-subtle" onClick={onClose} aria-hidden="true" />
      <div
        className="lb-pc-p6-menu"
        style={{ left, top }}
        role="menu"
        aria-label="Item actions"
      >
        {onShare && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item" onClick={() => run(onShare)}>
            <span style={{ color: 'var(--ink-2, #9a9aa0)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 15V4M8 8l4-4 4 4M5 12v7h14v-7" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>Share</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3, #6c6c72)' }}>{MOD}Shift+S</span>
          </button>
        )}

        {onAddToCollection && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item" onClick={() => run(onAddToCollection)}>
            <span style={{ color: 'var(--ink-2, #9a9aa0)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3l9 5-9 5-9-5z" />
                <path d="M3 13l9 5 9-5" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>Add to collection</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3, #6c6c72)' }}>{MOD}L</span>
          </button>
        )}

        {onToggleFavorite && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item" onClick={() => run(onToggleFavorite)}>
            <span style={{ color: isFavorite ? 'var(--warn, #f5a623)' : 'var(--ink-2, #9a9aa0)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill={isFavorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20s-7-4.4-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.6-7 10-7 10z" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>{isFavorite ? 'Remove from favorites' : 'Add to favorites'}</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3, #6c6c72)' }}>{MOD}D</span>
          </button>
        )}

        {onEditTags && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item" onClick={() => run(onEditTags)}>
            <span style={{ color: 'var(--ink-2, #9a9aa0)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>Edit tags</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3, #6c6c72)' }}>{MOD}T</span>
          </button>
        )}

        {hasTopGroup && hasMidGroup && <div className="lb-pc-p6-divider" />}

        {onReEnrich && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item" onClick={() => run(onReEnrich)}>
            <span style={{ color: 'var(--ink-2, #9a9aa0)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 11a8 8 0 00-14-4L4 9M4 4v5h5" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>Re-enrich</span>
          </button>
        )}

        {onOpenOriginal && item.url && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item" onClick={() => run(onOpenOriginal)}>
            <span style={{ color: 'var(--ink-2, #9a9aa0)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 17L17 7M9 7h8v8" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>Open original</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3, #6c6c72)' }}>{MOD}O</span>
          </button>
        )}

        {(hasTopGroup || hasMidGroup) && hasBottomGroup && <div className="lb-pc-p6-divider" />}

        {onArchive && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item" onClick={() => run(onArchive)}>
            <span style={{ color: 'var(--ink-2, #9a9aa0)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="5" rx="1" />
                <path d="M5 9v10h14V9M10 13h4" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>Archive</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3, #6c6c72)' }}>{MOD}E</span>
          </button>
        )}

        {onDelete && (
          <button type="button" role="menuitem" className="lb-pc-p6-menu-item is-danger" onClick={() => run(onDelete)}>
            <span style={{ color: 'var(--err, #ff6b61)', display: 'flex' }} aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
              </svg>
            </span>
            <span style={{ flex: 1 }}>Delete</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3, #6c6c72)' }}>Del</span>
          </button>
        )}
      </div>
    </>
  )
}

