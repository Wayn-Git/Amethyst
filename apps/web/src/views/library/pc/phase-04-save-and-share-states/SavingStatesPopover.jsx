import { useMemo, useState, useCallback } from 'react'
import { api } from '../../../../api.js'
import './save-and-share.css'

function cleanDisplayUrl(raw) {
  if (!raw) return ''
  return String(raw).trim().replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
}

function getProgressPercent(status) {
  if (status === 'enriching') return 75
  if (status === 'processing') return 50
  if (status === 'received') return 25
  return 0
}

function getStatusText(status) {
  if (status === 'enriching') return 'Enriching summary and tags'
  if (status === 'processing') return 'Reading link content'
  if (status === 'received') return 'Queued'
  return status || ''
}

export default function SavingStatesPopover({
  open,
  items = [],
  recentSavedIds = [],
  onClose,
  onRefresh,
  onOpenItem,
  showToast,
}) {
  const [busyIds, setBusyIds] = useState(() => new Set())

  const { savingItems, failedItems, savedItems } = useMemo(() => {
    const recentSet = new Set(recentSavedIds.map(String))
    const saving = []
    const failed = []
    const saved = []

    for (const it of items) {
      if (it.status === 'received' || it.status === 'processing' || it.status === 'enriching') {
        saving.push(it)
      } else if (it.status === 'failed') {
        failed.push(it)
      } else if (recentSet.has(String(it.id))) {
        saved.push(it)
      }
    }
    return { savingItems: saving, failedItems: failed, savedItems: saved }
  }, [items, recentSavedIds])

  const setBusy = (id, flag) => {
    setBusyIds((prev) => {
      const next = new Set(prev)
      if (flag) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const handleRetry = useCallback(async (item) => {
    setBusy(item.id, true)
    try {
      if (item.job_id) {
        await api.retryLibraryCapture(item.job_id)
      } else {
        await api.retryLibraryItem(item.id)
      }
      showToast?.('Retrying link capture', 'ok')
      onRefresh?.()
    } catch (err) {
      showToast?.(err?.message || 'Retry failed', 'bad')
    } finally {
      setBusy(item.id, false)
    }
  }, [onRefresh, showToast])

  const handleKeepPlainLink = useCallback(async (item) => {
    setBusy(item.id, true)
    try {
      await api.updateLibraryItem(item.id, { status: 'ready' })
      showToast?.('Saved as plain link', 'ok')
      onRefresh?.()
    } catch (err) {
      showToast?.(err?.message || 'Could not update item', 'bad')
    } finally {
      setBusy(item.id, false)
    }
  }, [onRefresh, showToast])

  const handleUndo = useCallback(async (item) => {
    setBusy(item.id, true)
    try {
      await api.deleteLibraryItem(item.id)
      showToast?.('Save undone', 'ok')
      onRefresh?.()
    } catch (err) {
      showToast?.(err?.message || 'Could not undo save', 'bad')
    } finally {
      setBusy(item.id, false)
    }
  }, [onRefresh, showToast])

  if (!open) return null

  const activeCount = savingItems.length + failedItems.length

  return (
    <div className="lb-pc-p4-popover" role="region" aria-label="Save status">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontSize: 16, fontWeight: 800, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: 'var(--accent-ink, #7aa9fa)', display: 'flex' }} aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 00-14-4L4 9M4 4v5h5M4 13a8 8 0 0014 4l2-2M20 20v-5h-5" />
            </svg>
          </span>
          <span>{activeCount > 0 ? `Syncing ${activeCount} ${activeCount === 1 ? 'save' : 'saves'}` : 'All saves synced'}</span>
        </div>
        {onClose && (
          <button type="button" className="lb-pc-p4-btn is-ghost" style={{ height: 28, padding: '0 8px' }} onClick={onClose}>
            Close
          </button>
        )}
      </div>

      {savingItems.length > 0 && (
        <>
          <div className="lb-pc-p4-sec-label mono" style={{ marginTop: 16, marginBottom: 8 }}>Saving now</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {savingItems.map((it) => {
              const pct = getProgressPercent(it.status)
              return (
                <div key={it.id} className="lb-pc-p4-card-saving">
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {it.title && it.title !== it.url ? it.title : 'Reading link…'}
                  </div>
                  {it.url && (
                    <div className="mono clamp1" style={{ fontSize: 11, color: 'var(--ink-2, #9a9aa0)', marginTop: 3 }}>
                      {cleanDisplayUrl(it.url)}
                    </div>
                  )}
                  <div className="lb-pc-p4-track">
                    <div className="lb-pc-p4-track-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', marginTop: 8 }}>
                    {getStatusText(it.status)}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {failedItems.length > 0 && (
        <>
          <div className="lb-pc-p4-sec-label mono" style={{ marginTop: 16, marginBottom: 8 }}>Needs attention</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {failedItems.map((it) => {
              const isBusy = busyIds.has(it.id)
              return (
                <div key={it.id} className="lb-pc-p4-card-err">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--err, #ff6b61)', fontSize: 13, fontWeight: 700 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 4l9 16H3z" />
                      <path d="M12 10v4M12 17v.01" />
                    </svg>
                    <span>Couldn’t read this link</span>
                  </div>
                  <div className="clamp2" style={{ fontSize: 12, color: 'var(--ink-2, #9a9aa0)', marginTop: 4 }}>
                    {[it.capture_note || 'Capture failed', cleanDisplayUrl(it.url)].filter(Boolean).join(' · ')}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                    <button
                      type="button"
                      className="lb-pc-p4-btn"
                      style={{ height: 30 }}
                      disabled={isBusy}
                      onClick={() => handleRetry(it)}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M20 11a8 8 0 00-14-4L4 9M4 4v5h5" />
                      </svg>
                      Try again
                    </button>
                    <button
                      type="button"
                      className="lb-pc-p4-btn is-ghost"
                      style={{ height: 30 }}
                      disabled={isBusy}
                      onClick={() => handleKeepPlainLink(it)}
                    >
                      Save as plain link
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {savedItems.length > 0 && (
        <>
          <div className="lb-pc-p4-sec-label mono" style={{ marginTop: 16, marginBottom: 8 }}>Saved</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {savedItems.map((it) => {
              const isBusy = busyIds.has(it.id)
              return (
                <div key={it.id} className="lb-pc-p4-preview">
                  <div
                    className="lb-pc-p4-thumb lb-pc-p4-thumb-sm"
                    style={{ cursor: onOpenItem ? 'pointer' : 'default' }}
                    onClick={() => onOpenItem?.(it)}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M6 3h9l4 4v14H6z" />
                      <path d="M14 3v5h5" />
                    </svg>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="clamp2" style={{ fontSize: 12.5, lineHeight: '16px', fontWeight: 600 }}>
                      {it.title || cleanDisplayUrl(it.url)}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', marginTop: 2 }}>
                      {[it.kind, cleanDisplayUrl(it.url), 'Saved to Library'].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="lb-pc-p4-btn is-tint"
                    style={{ height: 28, padding: '0 10px' }}
                    disabled={isBusy}
                    onClick={() => handleUndo(it)}
                  >
                    Undo
                  </button>
                </div>
              )
            })}
          </div>
        </>
      )}

      {savingItems.length === 0 && failedItems.length === 0 && savedItems.length === 0 && (
        <div style={{ fontSize: 13, color: 'var(--ink-2, #9a9aa0)', marginTop: 12 }}>
          No active saves in progress.
        </div>
      )}
    </div>
  )
}

