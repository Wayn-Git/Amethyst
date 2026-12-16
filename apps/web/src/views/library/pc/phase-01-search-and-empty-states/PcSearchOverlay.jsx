import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../../api.js'
import LibraryGrid from '../../LibraryGrid.jsx'
import { PcIcon } from '../phase-00-shell-and-library-list/PcIcons.jsx'
import './phase-01.css'

const SEARCH_TYPE_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'video', label: 'Videos' },
  { id: 'article', label: 'Articles' },
  { id: 'post', label: 'Posts' },
  { id: 'podcast', label: 'Podcasts' },
  { id: 'movie', label: 'Movies' },
  { id: 'recipe', label: 'Recipes' },
  { id: 'game', label: 'Games' },
  { id: 'book', label: 'Books' },
  { id: 'place', label: 'Places' },
  { id: 'product', label: 'Products' },
  { id: 'note', label: 'Notes' },
]

export default function PcSearchOverlay({
  open,
  items = [],
  cardActionProps = {},
  onClose,
  onSelectItem,
  onSelectTag,
}) {
  const [query, setQuery] = useState('')
  const [activeType, setActiveType] = useState('all')
  const [serverResults, setServerResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [realTags, setRealTags] = useState([])
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setTimeout(() => inputRef.current?.focus(), 40)

    let cancelled = false
    api
      .libraryTags()
      .then((res) => {
        if (cancelled) return
        const tags = Array.isArray(res?.tags) ? res.tags : []
        setRealTags(tags.slice(0, 12).map((t) => t.name || t).filter(Boolean))
      })
      .catch(() => {
        if (!cancelled) setRealTags([])
      })

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      cancelled = true
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  // Instant local match over loaded items
  const localResults = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const words = q.replace(/^#/, '').split(/\s+/).filter(Boolean)
    if (!words.length) return []

    return (items || []).filter((item) => {
      if (activeType !== 'all') {
        if (String(item.kind || '').toLowerCase() !== activeType) return false
      }
      const title = (item.title || '').toLowerCase()
      const notes = (
        item.notes ||
        item.summary ||
        item.description ||
        item.capture_note ||
        item.excerpt ||
        ''
      ).toLowerCase()
      const tags = Array.isArray(item.tags)
        ? item.tags.join(' ').toLowerCase()
        : String(item.tags || '').toLowerCase()
      const url = (item.url || '').toLowerCase()
      const author = (item.author || item.site || '').toLowerCase()
      const haystack = `${title} ${notes} ${tags} ${url} ${author}`
      return words.every((w) => haystack.includes(w))
    })
  }, [items, query, activeType])

  // Debounced backend search
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (!q) {
      setServerResults([])
      setLoading(false)
      return
    }

    const controller = new AbortController()
    setLoading(true)
    const timer = setTimeout(() => {
      api
        .library({
          q,
          kind: activeType === 'all' ? '' : activeType,
          limit: 100,
          signal: controller.signal,
        })
        .then((res) => {
          setServerResults(res?.items || [])
        })
        .catch(() => {
          setServerResults([])
        })
        .finally(() => {
          setLoading(false)
        })
    }, 200)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, query, activeType])

  const results = useMemo(() => {
    if (!query.trim()) return []
    const map = new Map()
    for (const it of localResults) {
      map.set(it.id, it)
    }
    for (const it of serverResults) {
      if (!map.has(it.id)) {
        map.set(it.id, it)
      }
    }
    return Array.from(map.values())
  }, [localResults, serverResults, query])

  if (!open) return null

  const trimmedQuery = query.trim()
  const suggestedTerms = realTags.slice(0, 5)

  return (
    <div
      className="pc-lib-root pc-lib-search-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Search Library"
    >
      <div className="pc-lib-container">
        <div className="pc-lib-search-bar">
          <span style={{ color: 'var(--mute)', display: 'inline-flex' }}>
            <PcIcon name="search" size={18} />
          </span>
          <input
            ref={inputRef}
            type="text"
            className="pc-lib-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your library…"
            aria-label="Search query"
          />
          {trimmedQuery ? (
            <button
              type="button"
              className="pc-lib-btn pc-lib-btn--ghost"
              style={{ height: 28, padding: '0 8px' }}
              onClick={() => setQuery('')}
            >
              Clear
            </button>
          ) : null}
          <button
            type="button"
            className="pc-lib-btn pc-lib-btn--ghost pc-lib-mono"
            style={{ height: 28, padding: '0 8px', fontSize: 11, color: 'var(--mute2)' }}
            onClick={onClose}
          >
            Esc to close
          </button>
        </div>

        <div className="pc-lib-filter-chips" role="tablist" aria-label="Filter results by type">
          {SEARCH_TYPE_CHIPS.map((chip) => {
            const isActive = activeType === chip.id
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`pc-lib-chip ${isActive ? 'is-active' : ''}`}
                onClick={() => setActiveType(isActive && chip.id !== 'all' ? 'all' : chip.id)}
              >
                <span>{chip.label}</span>
                {isActive && chip.id !== 'all' ? <PcIcon name="close" size={12} /> : null}
              </button>
            )
          })}
        </div>

        {!trimmedQuery ? (
          <div style={{ marginTop: 28 }}>
            {realTags.length > 0 ? (
              <div>
                <div
                  className="pc-lib-mono"
                  style={{
                    fontSize: 11,
                    letterSpacing: '0.1em',
                    color: 'var(--mute)',
                    marginBottom: 12,
                  }}
                >
                  BROWSE BY TAG
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {realTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="pc-lib-chip"
                      onClick={() => setQuery(tag)}
                    >
                      <span style={{ color: 'var(--blue-ink)' }}>#</span>
                      <span>{tag}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div style={{ color: 'var(--mute)', fontSize: 13.5 }}>
                Type to search titles, summaries, notes, tags, or URLs.
              </div>
            )}
          </div>
        ) : loading && results.length === 0 ? (
          <div style={{ marginTop: 28, color: 'var(--mute)', fontSize: 13.5 }}>
            Searching…
          </div>
        ) : results.length === 0 ? (
          <div className="pc-lib-empty-hero" style={{ marginTop: 60 }}>
            <div className="pc-lib-empty-icon">
              <PcIcon name="search" size={30} strokeWidth={1.6} />
            </div>
            <h2 className="pc-lib-empty-title">No results for “{trimmedQuery}”</h2>
            <p className="pc-lib-empty-desc">
              Nothing matches that{activeType !== 'all' ? ` in ${activeType}` : ''}. Try fewer words or remove a filter.
            </p>
            <div style={{ marginTop: 22, display: 'flex', justifyContent: 'center', gap: 10 }}>
              <button
                type="button"
                className="pc-lib-btn pc-lib-btn--primary"
                style={{ height: 38 }}
                onClick={() => {
                  setQuery('')
                  setActiveType('all')
                }}
              >
                Clear all filters
              </button>
            </div>
            {suggestedTerms.length > 0 ? (
              <div style={{ marginTop: 28 }}>
                <div
                  className="pc-lib-mono"
                  style={{
                    fontSize: 11,
                    fontWeight: 500,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: 'var(--mute2)',
                  }}
                >
                  Try instead
                </div>
                <div
                  style={{
                    marginTop: 10,
                    display: 'flex',
                    justifyContent: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  {suggestedTerms.map((term) => (
                    <button
                      key={term}
                      type="button"
                      className="pc-lib-chip"
                      onClick={() => setQuery(term)}
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <section aria-label="Search results">
            <div className="pc-lib-section-head">
              <span className="pc-lib-mono pc-lib-section-title">RESULTS</span>
              <span className="pc-lib-mono pc-lib-section-count">
                {results.length} {results.length === 1 ? 'item' : 'items'}
              </span>
              <span style={{ flex: 1 }} />
              <span className="pc-lib-section-meta">
                {results.length} {results.length === 1 ? 'match' : 'matches'}
              </span>
            </div>
            <LibraryGrid
              items={results}
              total={results.length}
              showing={results.length}
              totalShowing={results.length}
              {...cardActionProps}
              onSelect={onSelectItem}
              onTagClick={onSelectTag}
            />
          </section>
        )}
      </div>
    </div>
  )
}

