import { useEffect, useState, useCallback } from 'react'
import { api } from '../../../../api.js'
import './save-and-share.css'

const KIND_LABELS = {
  video: 'Video',
  article: 'Article',
  post: 'Post',
  podcast: 'Podcast',
  movie: 'Movie',
  recipe: 'Recipe',
  game: 'Game',
  book: 'Book',
  place: 'Place',
  product: 'Product',
  note: 'Note',
}

function getDomainFromUrl(rawUrl) {
  if (!rawUrl) return ''
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '')
  } catch {
    return String(rawUrl).replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
  }
}

function formatRelativeAge(isoDate) {
  if (!isoDate) return ''
  const ts = new Date(isoDate).getTime()
  if (Number.isNaN(ts)) return ''
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000))
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.round(diffHr / 24)
  return `${diffDay}d ago`
}

function buildStepsFromJob(job, item) {
  if (Array.isArray(job?.steps) && job.steps.length > 0) {
    return job.steps
  }
  const status = job?.status || item?.status || 'received'
  if (status === 'ready') {
    return [
      { title: 'Saved to Library', done: true },
      { title: 'Details and preview ready', done: true },
      { title: 'Summary and tags complete', done: true },
    ]
  }
  if (status === 'enriching') {
    return [
      { title: 'Saved to Library', done: true },
      { title: 'Details and preview ready', done: true },
      { title: 'Writing summary and tags', active: true, desc: 'Running in background' },
    ]
  }
  if (status === 'processing') {
    return [
      { title: 'Saved to Library', done: true },
      { title: 'Reading link details', active: true },
      { title: 'Summary and tags', done: false },
    ]
  }
  if (status === 'failed') {
    return [
      { title: 'Saved as link', done: true },
      { title: job?.error || item?.capture_note || 'Could not read page', failed: true },
    ]
  }
  return [
    { title: 'Queued for processing', active: true },
  ]
}

export default function ShareSaveSheet({
  open,
  shareData,
  collections = [],
  onClose,
  onSaved,
  onOpenItem,
  onUndo,
  showToast,
}) {
  const [phase, setPhase] = useState('save') // 'save' | 'saved' | 'duplicate' | 'failed'
  const [url, setUrl] = useState(() => (shareData?.url || shareData?.text || '').trim())
  const [title, setTitle] = useState(() => shareData?.title || (shareData?.url || shareData?.text || '').trim())
  const [author, setAuthor] = useState(() => shareData?.author || '')
  const [duration, setDuration] = useState(() => shareData?.duration || '')
  const [thumbnailUrl, setThumbnailUrl] = useState(() => shareData?.thumbnail || '')
  const [kind, setKind] = useState(() => shareData?.kind || 'article')
  const [detectedKind, setDetectedKind] = useState('')
  const [collection, setCollection] = useState(() => shareData?.collection || '')
  const [tags, setTags] = useState(() => (Array.isArray(shareData?.tags) ? shareData.tags : []))
  const [newTagInput, setNewTagInput] = useState('')
  const [showTagInput, setShowTagInput] = useState(false)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedItem, setSavedItem] = useState(null)
  const [duplicateItem, setDuplicateItem] = useState(null)
  const [jobStatus, setJobStatus] = useState(null)
  const [errorReason, setErrorReason] = useState('')

  useEffect(() => {
    if (!open || !shareData) {
      setPhase('save')
      setSavedItem(null)
      setDuplicateItem(null)
      setJobStatus(null)
      setErrorReason('')
      setShowTagInput(false)
      setNewTagInput('')
      return
    }

    const rawIncoming = (shareData.url || shareData.text || '').trim()
    const urlMatch = rawIncoming.match(/https?:\/\/[^\s()<>"']+/i)
    const cleanUrl = urlMatch ? urlMatch[0] : (rawIncoming.startsWith('http') ? rawIncoming : '')
    const surroundingText = urlMatch ? rawIncoming.replace(urlMatch[0], '').trim() : ''

    setUrl(cleanUrl || rawIncoming)
    setTitle(shareData.title && shareData.title !== rawIncoming ? shareData.title : (surroundingText || cleanUrl || rawIncoming))
    setAuthor(shareData.author || '')
    setDuration(shareData.duration || '')
    setThumbnailUrl(shareData.thumbnail || '')
    setKind(shareData.kind || 'article')
    setDetectedKind('')
    setCollection(shareData.collection || '')
    setTags(Array.isArray(shareData.tags) ? shareData.tags : [])
    setNote(shareData.note || '')
    setPhase('save')
    setSavedItem(null)
    setDuplicateItem(null)
    setErrorReason('')

    const detectTarget = cleanUrl || rawIncoming
    if (detectTarget && detectTarget.startsWith('http')) {
      let active = true
      api.libraryDetect(detectTarget)
        .then((det) => {
          if (!active || !det) return
          if (det.title) setTitle(det.title)
          if (det.author || det.creator) setAuthor(det.author || det.creator)
          if (det.duration) setDuration(det.duration)
          if (det.thumbnail_url || det.thumbnail) setThumbnailUrl(det.thumbnail_url || det.thumbnail)
          if (det.detected_kind || det.kind) {
            const k = det.detected_kind || det.kind
            setKind(k)
            setDetectedKind(k)
          }
          if (det.suggested_collection) setCollection(det.suggested_collection)
          if (Array.isArray(det.tags) && det.tags.length > 0) setTags(det.tags)
          if (det.exists || det.duplicate || det.existing_item) {
            setDuplicateItem(det.existing_item || det.item || det)
            setPhase('duplicate')
          }
        })
        .catch(() => {})
      return () => { active = false }
    }
  }, [open, shareData])

  // Poll real job status when in 'saved' phase
  useEffect(() => {
    if (!open || phase !== 'saved' || !savedItem?.id) return
    let active = true
    const poll = async () => {
      try {
        const res = await api.libraryJobStatus(savedItem.id)
        if (active && res) setJobStatus(res)
      } catch {
        // Keep last known jobStatus; never fabricate fake steps
      }
    }
    poll()
    const timer = setInterval(poll, 2500)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [open, phase, savedItem?.id])

  const handleSave = useCallback(async (forceDuplicate = false, fallbackFast = false) => {
    if (saving) return
    setSaving(true)
    setErrorReason('')
    try {
      let res
      if (shareData?.shareToken && !forceDuplicate && !fallbackFast) {
        res = await api.captureShare(url, shareData.shareToken, note)
      } else {
        res = await api.createLibraryItem({
          url,
          title: title || undefined,
          kind,
          collection: collection || undefined,
          tags,
          notes: note || undefined,
          force: forceDuplicate,
          fast: fallbackFast,
        })
      }

      if (res?.already_logged && !forceDuplicate) {
        setDuplicateItem(res.item || res)
        setPhase('duplicate')
        return
      }

      setSavedItem(res)
      if (res?.id && !fallbackFast) {
        api.enrichLibraryItem?.(res.id).catch(() => {})
      }
      setPhase('saved')
      onSaved?.(res)
    } catch (err) {
      if (err?.status === 409 || String(err?.message || '').toLowerCase().includes('duplicate')) {
        setPhase('duplicate')
      } else {
        setErrorReason(err?.message || '')
        setPhase('failed')
      }
    } finally {
      setSaving(false)
    }
  }, [saving, shareData?.shareToken, url, note, title, kind, collection, tags, onSaved])

  const handleRetry = useCallback(async () => {
    if (saving) return
    setSaving(true)
    try {
      if (savedItem?.id) {
        await api.retryLibraryItem(savedItem.id)
        setPhase('saved')
        onSaved?.(savedItem)
      } else {
        setSaving(false)
        await handleSave(false, false)
        return
      }
    } catch (err) {
      setErrorReason(err?.message || '')
      setPhase('failed')
    } finally {
      setSaving(false)
    }
  }, [saving, savedItem, handleSave, onSaved])

  const handleUndo = useCallback(async () => {
    if (!savedItem?.id) {
      onClose?.()
      return
    }
    try {
      await api.deleteLibraryItem(savedItem.id)
      showToast?.('Save undone', 'ok')
      onUndo?.(savedItem.id)
    } catch (err) {
      showToast?.(err?.message || 'Could not undo save', 'bad')
    }
    onClose?.()
  }, [savedItem, showToast, onUndo, onClose])

  const handleAddTag = () => {
    const clean = newTagInput.trim().toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9_-]/g, '')
    if (clean && !tags.includes(clean)) {
      setTags((prev) => [...prev, clean])
    }
    setNewTagInput('')
    setShowTagInput(false)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const domain = getDomainFromUrl(url)
  const displayThumb = thumbnailUrl || (savedItem?.id ? api.thumbnailUrl(savedItem.id) : '')
  const steps = buildStepsFromJob(jobStatus, savedItem)
  const dupTarget = duplicateItem || savedItem

  return (
    <>
      <div className="lb-pc-p4-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="lb-pc-p4-sheet" role="dialog" aria-modal="true" aria-label="Save to Amethyst">
        {phase === 'save' && (
          <div>
            <div className="lb-pc-p4-head">
              <div className="lb-pc-p4-brand">
                <span className="lb-pc-p4-brand-badge" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
                    <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" />
                  </svg>
                </span>
                <span>Save to Amethyst</span>
              </div>
              <button type="button" className="lb-pc-p4-btn is-ghost" style={{ height: 28, padding: '0 8px' }} onClick={onClose}>
                Cancel
              </button>
            </div>

            <div className="lb-pc-p4-preview">
              <div className="lb-pc-p4-thumb">
                {displayThumb ? (
                  <img src={displayThumb} alt="" />
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M8 5l11 7-11 7z" />
                  </svg>
                )}
                {duration && <span className="lb-pc-p4-duration mono">{duration}</span>}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="clamp2" style={{ fontSize: 13, lineHeight: '17px', fontWeight: 700 }}>
                  {title || url}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', marginTop: 2 }}>
                  {[domain, author].filter(Boolean).join(' · ') || 'Web link'}
                </div>
              </div>
            </div>

            <div className="lb-pc-p4-row">
              <span className="lb-pc-p4-row-label">Saving as</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="lb-pc-p4-type-pill" style={{ position: 'relative' }}>
                  <span>{KIND_LABELS[kind] || kind}</span>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 9l7 7 7-7" />
                  </svg>
                  <select
                    aria-label="Saving as"
                    className="lb-pc-p4-select"
                    style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%' }}
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    {Object.entries(KIND_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>{lbl}</option>
                    ))}
                  </select>
                </span>
                {detectedKind === kind && (
                  <span style={{ color: 'var(--ink-2, #9a9aa0)', fontWeight: 500, fontSize: 11.5 }}>Detected</span>
                )}
              </span>
            </div>

            <div className="lb-pc-p4-row">
              <span className="lb-pc-p4-row-label">Collection</span>
              <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <span>{collection || 'None'}</span>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 9l7 7 7-7" />
                </svg>
                <select
                  aria-label="Collection"
                  className="lb-pc-p4-select"
                  style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', height: '100%' }}
                  value={collection}
                  onChange={(e) => setCollection(e.target.value)}
                >
                  <option value="">None</option>
                  {collections.map((c) => {
                    const name = typeof c === 'string' ? c : (c.title || c.name)
                    return <option key={c.id || name} value={name}>{name}</option>
                  })}
                  {collection && !collections.some((c) => (typeof c === 'string' ? c : (c.title || c.name)) === collection) && (
                    <option value={collection}>{collection}</option>
                  )}
                </select>
              </span>
            </div>

            <div className="lb-pc-p4-sec-label mono">Tags</div>
            <div className="lb-pc-p4-tags">
              {tags.map((t) => {
                const clean = String(t).replace(/^#+/, '')
                return (
                  <button
                    key={clean}
                    type="button"
                    className="lb-pc-p4-tag mono"
                    title="Remove tag"
                    onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                  >
                    <span style={{ color: 'var(--accent-ink, #7aa9fa)' }}>#</span>
                    {clean}
                  </button>
                )
              })}
              {showTagInput ? (
                <input
                  type="text"
                  autoFocus
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddTag()
                    if (e.key === 'Escape') setShowTagInput(false)
                  }}
                  onBlur={handleAddTag}
                  placeholder="tag"
                  style={{
                    height: 22,
                    width: 84,
                    padding: '0 8px',
                    borderRadius: 5,
                    border: '1px solid var(--accent, #3b82f6)',
                    background: 'var(--surface-2, #1d1d1f)',
                    color: 'var(--ink, #f2f2f3)',
                    fontSize: 11,
                  }}
                />
              ) : (
                <button type="button" className="lb-pc-p4-tag-add mono" onClick={() => setShowTagInput(true)}>
                  + Tag
                </button>
              )}
            </div>

            <div className="lb-pc-p4-sec-label mono" style={{ marginTop: 14 }}>Note</div>
            <textarea
              className="lb-pc-p4-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add a note (optional)"
            />

            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="lb-pc-p4-btn is-primary"
                style={{ width: '100%', height: 40, fontSize: 14 }}
                disabled={saving || !url}
                onClick={() => handleSave(false, false)}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        )}

        {phase === 'saved' && (
          <div>
            <div className="lb-pc-p4-center-head">
              <span className="lb-pc-p4-status-icon is-ok" aria-hidden="true">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              <h1 className="lb-pc-p4-title">Saved to Library</h1>
              <div className="lb-pc-p4-sub">
                {jobStatus?.status === 'ready' ? 'Ready to read' : 'Processing in background'}
              </div>
            </div>

            <div className="lb-pc-p4-preview">
              <div className="lb-pc-p4-thumb">
                {displayThumb ? (
                  <img src={displayThumb} alt="" />
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M8 5l11 7-11 7z" />
                  </svg>
                )}
                {duration && <span className="lb-pc-p4-duration mono">{duration}</span>}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="clamp2" style={{ fontSize: 13, lineHeight: '17px', fontWeight: 700 }}>
                  {savedItem?.title || title || url}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', marginTop: 2 }}>
                  {[KIND_LABELS[savedItem?.kind || kind] || kind, collection].filter(Boolean).join(' · ')}
                </div>
              </div>
            </div>

            <div className="lb-pc-p4-sec-label mono" style={{ marginTop: 16 }}>Status</div>
            {steps.map((st, idx) => (
              <div key={idx}>
                <div className="lb-pc-p4-step">
                  <span
                    className={`lb-pc-p4-step-dot ${st.done ? 'is-done' : st.active ? 'is-active' : 'is-pending'}`}
                    aria-hidden="true"
                  >
                    {st.done && (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    )}
                  </span>
                  <span>{st.title}</span>
                </div>
                {st.desc && (
                  <div style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', margin: '0 0 4px 28px' }}>
                    {st.desc}
                  </div>
                )}
              </div>
            ))}

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              {savedItem?.id && (
                <button type="button" className="lb-pc-p4-btn is-ghost" style={{ height: 38 }} onClick={handleUndo}>
                  Undo
                </button>
              )}
              {savedItem?.id && onOpenItem && (
                <button
                  type="button"
                  className="lb-pc-p4-btn"
                  style={{ flex: 1, height: 38 }}
                  onClick={() => {
                    onClose?.()
                    onOpenItem(savedItem)
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M7 17L17 7M9 7h8v8" />
                  </svg>
                  Open in Amethyst
                </button>
              )}
              <button
                type="button"
                className="lb-pc-p4-btn is-primary"
                style={{ width: 80, height: 38 }}
                onClick={onClose}
              >
                Done
              </button>
            </div>
          </div>
        )}

        {phase === 'duplicate' && (
          <div>
            <div className="lb-pc-p4-center-head">
              <span className="lb-pc-p4-status-icon is-soft" aria-hidden="true">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 3h12v18l-6-4-6 4z" />
                </svg>
              </span>
              <h1 className="lb-pc-p4-title">Already in your Library</h1>
              <div className="lb-pc-p4-sub">
                {[
                  dupTarget?.created_at ? `Saved ${formatRelativeAge(dupTarget.created_at)}` : 'Already saved',
                  dupTarget?.collection || collection,
                ].filter(Boolean).join(' in ')}
              </div>
            </div>

            <div className="lb-pc-p4-preview">
              <div className="lb-pc-p4-thumb">
                {displayThumb ? (
                  <img src={displayThumb} alt="" />
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M8 5l11 7-11 7z" />
                  </svg>
                )}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="clamp2" style={{ fontSize: 13, lineHeight: '17px', fontWeight: 700 }}>
                  {dupTarget?.title || title || url}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', marginTop: 2 }}>
                  {[KIND_LABELS[dupTarget?.kind || kind] || kind, dupTarget?.collection || domain].filter(Boolean).join(' · ')}
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
              {dupTarget?.id && onOpenItem && (
                <button
                  type="button"
                  className="lb-pc-p4-btn is-primary"
                  style={{ height: 40 }}
                  onClick={() => {
                    onClose?.()
                    onOpenItem(dupTarget)
                  }}
                >
                  Open existing
                </button>
              )}
              <button
                type="button"
                className="lb-pc-p4-btn"
                style={{ height: 40 }}
                disabled={saving}
                onClick={() => handleSave(true, false)}
              >
                {saving ? 'Saving…' : 'Save again'}
              </button>
              <button type="button" className="lb-pc-p4-btn is-ghost" style={{ height: 36 }} onClick={onClose}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {phase === 'failed' && (
          <div>
            <div className="lb-pc-p4-center-head">
              <span className="lb-pc-p4-status-icon is-err" aria-hidden="true">
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 4l9 16H3z" />
                  <path d="M12 10v4M12 17v.01" />
                </svg>
              </span>
              <h1 className="lb-pc-p4-title">Couldn’t read that link</h1>
              <div className="lb-pc-p4-sub">
                {errorReason || 'Could not extract content from this URL.'}
              </div>
            </div>

            <div className="lb-pc-p4-preview">
              <div className="lb-pc-p4-thumb">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
                </svg>
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="clamp2" style={{ fontSize: 13, lineHeight: '17px', fontWeight: 700 }}>
                  {title || url}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', marginTop: 2 }}>
                  Link · {domain || url}
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
              <button
                type="button"
                className="lb-pc-p4-btn is-primary"
                style={{ height: 40 }}
                disabled={saving}
                onClick={handleRetry}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 11a8 8 0 00-14-4L4 9M4 4v5h5" />
                </svg>
                {saving ? 'Retrying…' : 'Try again'}
              </button>
              <button
                type="button"
                className="lb-pc-p4-btn"
                style={{ height: 40 }}
                disabled={saving}
                onClick={() => handleSave(false, true)}
              >
                Keep as link
              </button>
              <button type="button" className="lb-pc-p4-btn is-ghost" style={{ height: 36 }} onClick={onClose}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
