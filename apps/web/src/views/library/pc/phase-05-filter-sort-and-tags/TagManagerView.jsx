import { useEffect, useMemo, useState, useCallback } from 'react'
import { api } from '../../../../api.js'
import './filter-sort-tags.css'

export default function TagManagerView({
  open = true,
  onClose,
  onTagsChanged,
  showToast,
}) {
  const [tags, setTags] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [editingTag, setEditingTag] = useState(null)
  const [renameValue, setRenameValue] = useState('')
  const [mergeSource, setMergeSource] = useState(null)
  const [mergeTarget, setMergeTarget] = useState('')
  const [newTagInput, setNewTagInput] = useState('')
  const [showNewTag, setShowNewTag] = useState(false)
  const [dismissedSuggested, setDismissedSuggested] = useState(false)

  const loadTags = useCallback(() => {
    setLoading(true)
    api.libraryTags()
      .then((res) => {
        setTags(Array.isArray(res?.tags) ? res.tags : [])
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (open) {
      loadTags()
      setDismissedSuggested(false)
    }
  }, [open, loadTags])

  const filteredTags = useMemo(() => {
    if (!search.trim()) return tags
    const q = search.trim().toLowerCase()
    return tags.filter((t) => t.name.toLowerCase().includes(q))
  }, [tags, search])

  const suggestedPair = useMemo(() => {
    if (dismissedSuggested || tags.length < 2) return null
    return { primary: tags[0], secondary: tags[1] }
  }, [tags, dismissedSuggested])

  const handleRenameSubmit = async (tag) => {
    const nextName = renameValue.trim().toLowerCase().replace(/^#+/, '')
    if (!nextName || nextName === tag.name) {
      setEditingTag(null)
      return
    }
    try {
      await api.libraryRenameTag(tag.name, nextName)
      showToast?.(`Renamed #${tag.name} to #${nextName}`, 'ok')
      setEditingTag(null)
      loadTags()
      onTagsChanged?.()
    } catch (err) {
      showToast?.(err?.message || 'Rename failed', 'bad')
    }
  }

  const handleMerge = async (sourceName, targetName) => {
    if (!sourceName || !targetName || sourceName === targetName) return
    try {
      await api.libraryMergeTags([sourceName], targetName)
      showToast?.(`Merged #${sourceName} into #${targetName}`, 'ok')
      setMergeSource(null)
      setMergeTarget('')
      loadTags()
      onTagsChanged?.()
    } catch (err) {
      showToast?.(err?.message || 'Merge failed', 'bad')
    }
  }

  const handleDelete = async (tag) => {
    try {
      await api.libraryDeleteTag(tag.name)
      showToast?.(`Removed #${tag.name}`, 'ok')
      loadTags()
      onTagsChanged?.()
    } catch (err) {
      showToast?.(err?.message || 'Delete failed', 'bad')
    }
  }

  const handleCreateLocalTag = () => {
    const name = newTagInput.trim().toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9_-]/g, '')
    if (!name) {
      setShowNewTag(false)
      return
    }
    if (!tags.some((t) => t.name === name)) {
      setTags((prev) => [{ name, count: 0 }, ...prev])
    }
    setNewTagInput('')
    setShowNewTag(false)
  }

  if (!open) return null

  return (
    <div className="lb-pc-p5-tags-wrap">
      <div className="lb-pc-p5-tags-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {onClose && (
            <button type="button" className="lb-pc-p5-btn" style={{ width: 34, padding: 0 }} aria-label="Back to Library" onClick={onClose}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M19 12H5M11 6l-6 6 6 6" />
              </svg>
            </button>
          )}
          <h1 className="lb-pc-p5-tags-title">Tags</h1>
          <span className="lb-pc-p5-count-badge mono">
            {tags.length} {tags.length === 1 ? 'tag' : 'tags'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {tags.length >= 2 && (
            <button
              type="button"
              className="lb-pc-p5-btn"
              onClick={() => {
                setMergeSource(tags[1].name)
                setMergeTarget(tags[0].name)
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3l9 5-9 5-9-5z" />
                <path d="M3 13l9 5 9-5" />
              </svg>
              Merge
            </button>
          )}
          <button type="button" className="lb-pc-p5-btn is-primary" onClick={() => setShowNewTag((v) => !v)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New tag
          </button>
        </div>
      </div>

      {showNewTag && (
        <div className="lb-pc-p5-card" style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="text"
            autoFocus
            value={newTagInput}
            onChange={(e) => setNewTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreateLocalTag()
              if (e.key === 'Escape') setShowNewTag(false)
            }}
            placeholder="Tag name"
            className="lb-pc-p5-search-input"
            style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #262628)', background: 'var(--surface-2, #1d1d1f)' }}
          />
          <button type="button" className="lb-pc-p5-btn is-primary" onClick={handleCreateLocalTag}>Add</button>
          <button type="button" className="lb-pc-p5-btn is-ghost" onClick={() => setShowNewTag(false)}>Cancel</button>
        </div>
      )}

      {mergeSource && (
        <div className="lb-pc-p5-card" style={{ marginBottom: 16, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13 }}>Merge <strong>#{mergeSource}</strong> into</span>
          <select
            aria-label="Target tag"
            value={mergeTarget}
            onChange={(e) => setMergeTarget(e.target.value)}
            style={{
              height: 32,
              padding: '0 8px',
              borderRadius: 6,
              border: '1px solid var(--border, #262628)',
              background: 'var(--surface-2, #1d1d1f)',
              color: 'var(--ink, #f2f2f3)',
            }}
          >
            {tags.filter((t) => t.name !== mergeSource).map((t) => (
              <option key={t.name} value={t.name}>#{t.name}</option>
            ))}
          </select>
          <button type="button" className="lb-pc-p5-btn is-primary" style={{ height: 32 }} onClick={() => handleMerge(mergeSource, mergeTarget)}>
            Confirm merge
          </button>
          <button type="button" className="lb-pc-p5-btn is-ghost" style={{ height: 32 }} onClick={() => setMergeSource(null)}>
            Cancel
          </button>
        </div>
      )}

      <div className="lb-pc-p5-tags-grid">
        <div className="lb-pc-p5-card">
          <div className="lb-pc-p5-search-box">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              type="text"
              className="lb-pc-p5-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a tag"
              aria-label="Find a tag"
            />
          </div>

          <div className="mono" style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-3, #6c6c72)', padding: '6px 0' }}>
            All tags
          </div>

          {loading && tags.length === 0 ? (
            <div style={{ padding: '20px 0', fontSize: 13, color: 'var(--ink-2, #9a9aa0)' }}>Loading tags…</div>
          ) : filteredTags.length === 0 ? (
            <div style={{ padding: '20px 0', fontSize: 13, color: 'var(--ink-2, #9a9aa0)' }}>No tags found.</div>
          ) : (
            filteredTags.map((tag) => {
              const isEditing = editingTag === tag.name
              return (
                <div key={tag.name} className="lb-pc-p5-tag-row">
                  <span className="lb-pc-p5-tag-icon" aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16" />
                    </svg>
                  </span>

                  {isEditing ? (
                    <input
                      type="text"
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameSubmit(tag)
                        if (e.key === 'Escape') setEditingTag(null)
                      }}
                      style={{
                        flex: 1,
                        height: 30,
                        padding: '0 8px',
                        borderRadius: 6,
                        border: '1px solid var(--accent, #3b82f6)',
                        background: 'var(--surface-2, #1d1d1f)',
                        color: 'var(--ink, #f2f2f3)',
                        fontSize: 13,
                      }}
                    />
                  ) : (
                    <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{tag.name}</span>
                  )}

                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-2, #9a9aa0)', width: 90, textAlign: 'right' }}>
                    {tag.count} {tag.count === 1 ? 'item' : 'items'}
                  </span>

                  {isEditing ? (
                    <>
                      <button type="button" className="lb-pc-p5-btn is-primary" style={{ height: 28 }} onClick={() => handleRenameSubmit(tag)}>
                        Save
                      </button>
                      <button type="button" className="lb-pc-p5-btn is-ghost" style={{ height: 28 }} onClick={() => setEditingTag(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="lb-pc-p5-btn is-ghost"
                        style={{ height: 28 }}
                        onClick={() => {
                          setEditingTag(tag.name)
                          setRenameValue(tag.name)
                        }}
                      >
                        Rename
                      </button>
                      {tags.length >= 2 && (
                        <button
                          type="button"
                          className="lb-pc-p5-btn is-ghost"
                          style={{ height: 28 }}
                          onClick={() => {
                            const fallbackTarget = tags.find((t) => t.name !== tag.name)?.name || ''
                            setMergeSource(tag.name)
                            setMergeTarget(fallbackTarget)
                          }}
                        >
                          Merge
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Delete ${tag.name}`}
                        className="lb-pc-p5-btn is-danger"
                        style={{ height: 28, width: 28, padding: 0 }}
                        onClick={() => handleDelete(tag)}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
                        </svg>
                      </button>
                    </>
                  )}
                </div>
              )
            })
          )}
        </div>

        {suggestedPair && (
          <div>
            <div className="lb-pc-p5-card">
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>Suggested</div>
              <div style={{ marginTop: 12, fontSize: 13, lineHeight: '22px' }}>
                Merge{' '}
                <span className="lb-pc-p5-tag-chip mono" style={{ cursor: 'default' }}>
                  <span style={{ color: 'var(--accent-ink, #7aa9fa)' }}>#</span>
                  {suggestedPair.primary.name}
                </span>{' '}
                and{' '}
                <span className="lb-pc-p5-tag-chip mono" style={{ cursor: 'default' }}>
                  <span style={{ color: 'var(--accent-ink, #7aa9fa)' }}>#</span>
                  {suggestedPair.secondary.name}
                </span>
                ?
              </div>
              <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="lb-pc-p5-btn is-primary"
                  style={{ height: 32 }}
                  onClick={() => handleMerge(suggestedPair.secondary.name, suggestedPair.primary.name)}
                >
                  Merge
                </button>
                <button
                  type="button"
                  className="lb-pc-p5-btn is-ghost"
                  style={{ height: 32 }}
                  onClick={() => setDismissedSuggested(true)}
                >
                  Not now
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

