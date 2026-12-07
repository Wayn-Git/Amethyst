import { useEffect, useState } from 'react'
import { api } from '../../../../api.js'
import './filter-sort-tags.css'

const TYPE_OPTIONS = [
  { id: 'video', label: 'Video' },
  { id: 'article', label: 'Article' },
  { id: 'post', label: 'Post' },
  { id: 'podcast', label: 'Podcast' },
  { id: 'movie', label: 'Movie' },
  { id: 'recipe', label: 'Recipe' },
  { id: 'game', label: 'Game' },
  { id: 'book', label: 'Book' },
  { id: 'place', label: 'Place' },
  { id: 'product', label: 'Product' },
  { id: 'note', label: 'Note' },
]

const SAVED_RANGES = [
  { id: 'any', label: 'Any time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
]

const STATUS_OPTIONS = [
  { id: 'wishlist', label: 'Wishlist' },
  { id: 'playing', label: 'Playing' },
  { id: 'played', label: 'Played' },
  { id: 'watchlist', label: 'Watchlist' },
  { id: 'favorites', label: 'Favorites' },
]

const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'a_to_z', label: 'A to Z' },
  { id: 'last_opened', label: 'Last opened' },
]

function rangeToIsoDate(range) {
  if (!range || range === 'any') return ''
  const d = new Date()
  if (range === '7d') d.setDate(d.getDate() - 7)
  else if (range === '30d') d.setDate(d.getDate() - 30)
  return d.toISOString().slice(0, 10)
}

export default function FilterSortDrawer({
  open,
  onClose,
  filters = {},
  onApply,
}) {
  const [selectedTypes, setSelectedTypes] = useState(() => new Set(filters.types || []))
  const [savedRange, setSavedRange] = useState(filters.savedRange || 'any')
  const [status, setStatus] = useState(filters.status || '')
  const [selectedTags, setSelectedTags] = useState(() => new Set(filters.tags || []))
  const [sort, setSort] = useState(filters.sort || 'newest')
  const [availableTags, setAvailableTags] = useState([])
  const [resultCount, setResultCount] = useState(null)

  useEffect(() => {
    if (!open) return
    setSelectedTypes(new Set(filters.types || []))
    setSavedRange(filters.savedRange || 'any')
    setStatus(filters.status || '')
    setSelectedTags(new Set(filters.tags || []))
    setSort(filters.sort || 'newest')
  }, [open, filters])

  useEffect(() => {
    if (!open) return
    let active = true
    api.libraryTags()
      .then((res) => {
        if (active && Array.isArray(res?.tags)) {
          setAvailableTags(res.tags.slice(0, 16))
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    if (!open) return
    let active = true
    const timer = setTimeout(() => {
      const typesStr = Array.from(selectedTypes).join(',')
      const tagsStr = Array.from(selectedTags).join(',')
      const fromDate = rangeToIsoDate(savedRange)
      api.library({
        types: typesStr,
        tags: tagsStr,
        status: status && status !== 'favorites' ? status : '',
        from: fromDate,
        limit: 500,
      })
        .then((res) => {
          if (!active) return
          let matched = Array.isArray(res?.items) ? res.items : []
          if (status === 'favorites') {
            matched = matched.filter((it) => Boolean(it.is_favorite || it.favorite || it.rating === 5))
          }
          setResultCount(matched.length)
        })
        .catch(() => {})
    }, 200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [open, selectedTypes, selectedTags, status, sort, savedRange])

  const toggleType = (id) => {
    setSelectedTypes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleTag = (name) => {
    setSelectedTags((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const handleReset = () => {
    setSelectedTypes(new Set())
    setSavedRange('any')
    setStatus('')
    setSelectedTags(new Set())
    setSort('newest')
  }

  const handleApply = () => {
    onApply?.({
      types: Array.from(selectedTypes),
      savedRange,
      status,
      tags: Array.from(selectedTags),
      sort,
    })
    onClose?.()
  }

  if (!open) return null

  return (
    <>
      <div className="lb-pc-p5-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="lb-pc-p5-drawer" role="dialog" aria-modal="true" aria-label="Filter and sort">
        <div className="lb-pc-p5-drawer-head">
          <h1 className="lb-pc-p5-drawer-title">Filter and sort</h1>
          <button type="button" className="lb-pc-p5-btn is-ghost" style={{ height: 30 }} onClick={handleReset}>
            Reset
          </button>
        </div>

        <div className="lb-pc-p5-drawer-body">
          <div className="lb-pc-p5-sec-label mono">Type</div>
          <div className="lb-pc-p5-chips">
            {TYPE_OPTIONS.map((t) => {
              const on = selectedTypes.has(t.id)
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  className={`lb-pc-p5-chip ${on ? 'is-active' : ''}`}
                  onClick={() => toggleType(t.id)}
                >
                  {t.label}
                </button>
              )
            })}
          </div>

          <div className="lb-pc-p5-sec-label mono">Saved</div>
          <div className="lb-pc-p5-chips">
            {SAVED_RANGES.map((r) => {
              const on = savedRange === r.id
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={on}
                  className={`lb-pc-p5-chip ${on ? 'is-active' : ''}`}
                  onClick={() => setSavedRange(r.id)}
                >
                  {r.label}
                </button>
              )
            })}
          </div>

          <div className="lb-pc-p5-sec-label mono">Status</div>
          <div className="lb-pc-p5-chips">
            {STATUS_OPTIONS.map((s) => {
              const on = status === s.id
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  className={`lb-pc-p5-chip ${on ? 'is-active' : ''}`}
                  onClick={() => setStatus(on ? '' : s.id)}
                >
                  {s.label}
                </button>
              )
            })}
          </div>

          {availableTags.length > 0 && (
            <>
              <div className="lb-pc-p5-sec-label mono">Tags</div>
              <div className="lb-pc-p5-chips">
                {availableTags.map((tg) => {
                  const on = selectedTags.has(tg.name)
                  return (
                    <button
                      key={tg.name}
                      type="button"
                      aria-pressed={on}
                      className={`lb-pc-p5-tag-chip mono ${on ? 'is-active' : ''}`}
                      onClick={() => toggleTag(tg.name)}
                    >
                      <span style={{ color: on ? '#ffffff' : 'var(--accent-ink, #7aa9fa)' }}>#</span>
                      {tg.name}
                    </button>
                  )
                })}
              </div>
            </>
          )}

          <div className="lb-pc-p5-sec-label mono">Sort by</div>
          <div className="lb-pc-p5-chips">
            {SORT_OPTIONS.map((o) => {
              const on = sort === o.id
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={on}
                  className={`lb-pc-p5-chip ${on ? 'is-active' : ''}`}
                  onClick={() => setSort(o.id)}
                >
                  {o.label}
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ paddingTop: 12 }}>
          <button
            type="button"
            className="lb-pc-p5-btn is-primary"
            style={{ width: '100%', height: 42, fontSize: 14 }}
            onClick={handleApply}
          >
            {resultCount === null ? 'Show results' : `Show ${resultCount} ${resultCount === 1 ? 'result' : 'results'}`}
          </button>
        </div>
      </aside>
    </>
  )
}

