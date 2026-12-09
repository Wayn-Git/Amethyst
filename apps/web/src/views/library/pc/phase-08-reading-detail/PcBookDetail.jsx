import React, { useState, useMemo, useEffect } from 'react'
import { api } from '../../../../api.js'
import { getDomain } from '../../LibraryCard.jsx'
import {
  PcIcon,
  PcDetailShell,
  PcDetailSidebar,
  PcTabs,
  PcSegmentedControl,
  PcLinksTab,
  PcNotesTab,
  PcItemMedia,
  PcFormattedProse,
  usePcDetailItem,
  normalizeArray,
  normalizeEntity,
  normalizeExtraData,
  parseSummaryParts,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import './pc-reading-detail.css'

const BOOK_STATUS_OPTIONS = [
  { key: 'unstarted', label: 'Want to read' },
  { key: 'in_progress', label: 'Reading' },
  { key: 'completed', label: 'Read' },
]

const GET_MODE_OPTIONS = [
  { key: 'buy', label: 'Buy' },
  { key: 'borrow', label: 'Borrow' },
  { key: 'audiobook', label: 'Audiobook' },
]

function buildBookSearchLinks(title, author, isbn, mode) {
  const cleanTitle = String(title || '').trim()
  if (!cleanTitle) return []
  const query = encodeURIComponent([cleanTitle, author].filter(Boolean).join(' '))
  const isbnOrQuery = encodeURIComponent(isbn || cleanTitle)

  if (mode === 'borrow') {
    return [
      {
        title: 'Open Library',
        subtitle: 'Free borrowing & lending editions',
        url: `https://openlibrary.org/search?q=${isbnOrQuery}`,
        badge: 'Search',
      },
      {
        title: 'Libby / OverDrive',
        subtitle: 'Borrow eBook or audiobook from local library',
        url: `https://www.overdrive.com/search?q=${query}`,
        badge: 'Search',
      },
      {
        title: 'WorldCat Libraries',
        subtitle: 'Find print & digital copies near you',
        url: `https://search.worldcat.org/search?q=${isbnOrQuery}`,
        badge: 'Search',
      },
    ]
  }
  if (mode === 'audiobook') {
    return [
      {
        title: 'Audible',
        subtitle: 'Listen on Audible',
        url: `https://www.audible.com/search?keywords=${query}`,
        badge: 'Search',
      },
      {
        title: 'Libro.fm',
        subtitle: 'Support independent bookstores',
        url: `https://libro.fm/search?q=${query}`,
        badge: 'Search',
      },
      {
        title: 'Spotify Audiobooks',
        subtitle: 'Search audiobooks on Spotify',
        url: `https://open.spotify.com/search/${query}`,
        badge: 'Search',
      },
    ]
  }
  return [
    {
      title: 'Bookshop.org',
      subtitle: 'Buy online & support local bookstores',
      url: `https://bookshop.org/beta-search?keywords=${query}`,
      badge: 'Search',
    },
    {
      title: 'Amazon Books',
      subtitle: 'Hardcover, paperback, and Kindle',
      url: `https://www.amazon.com/s?k=${query}&i=stripbooks`,
      badge: 'Search',
    },
    {
      title: 'Google Play Books',
      subtitle: 'Digital eBook edition',
      url: `https://play.google.com/store/search?q=${query}&c=books`,
      badge: 'Search',
    },
  ]
}

export default function PcBookDetail({
  item: initialItem,
  backLabel = null,
  onClose,
  onUpdate,
  onDelete,
  onSyntheticPatch,
  onSaveSynthetic,
  onToggleSyntheticChecked,
  toast,
}) {
  const {
    item,
    harvestedLinks,
    lists,
    enriching,
    isProcessing,
    patchItem,
    handleEnrich,
    handleToggleFavorite,
    handleDelete,
    handleShare,
    handleOpenOriginal,
    handleToggleCollection,
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose, onSyntheticPatch, toast })

  const [activeTab, setActiveTab] = useState('overview')
  const [getMode, setGetMode] = useState('buy')
  const [pageEditorMode, setPageEditorMode] = useState(null) // 'page' | 'session' | null
  const [pageInput, setPageInput] = useState('')
  const [totalPagesInput, setTotalPagesInput] = useState('')
  const [sessionDeltaInput, setSessionDeltaInput] = useState('')
  const [addingHighlight, setAddingHighlight] = useState(false)
  const [hlText, setHlText] = useState('')
  const [hlPage, setHlPage] = useState('')
  const [hydratedLookup, setHydratedLookup] = useState(null)

  const entity = useMemo(() => normalizeEntity(item), [item])
  const extra = useMemo(() => normalizeExtraData(item), [item])
  const attrs = useMemo(() => (entity?.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}), [entity])

  const lookupFields = useMemo(() => {
    if (!hydratedLookup?.fields || typeof hydratedLookup.fields !== 'object') return {}
    const mapped = {}
    for (const [k, v] of Object.entries(hydratedLookup.fields)) {
      mapped[k] = v && typeof v === 'object' && 'value' in v ? v.value : v
    }
    return mapped
  }, [hydratedLookup])

  const lookupAttrs = useMemo(
    () => (lookupFields.attributes && typeof lookupFields.attributes === 'object' ? lookupFields.attributes : {}),
    [lookupFields]
  )

  const attr = (...keys) => {
    const sources = [item, attrs, extra, entity, lookupAttrs, lookupFields]
    for (const k of keys) {
      const lower = k.toLowerCase()
      for (const src of sources) {
        if (!src || typeof src !== 'object') continue
        if (src[k] != null && typeof src[k] !== 'object' && String(src[k]).trim() !== '') return src[k]
        for (const [ak, av] of Object.entries(src)) {
          if (ak.toLowerCase() === lower && av != null && typeof av !== 'object' && String(av).trim() !== '') return av
        }
      }
    }
    return ''
  }

  const author = attr('author', 'authors', 'writer') || item?.author || ''
  const year = attr('year', 'published_year', 'published', 'publication_year', 'release_date') || ''
  const pagesRaw = attr('pages', 'page_count', 'number_of_pages', 'pages_count')
  const totalPages = Number(pagesRaw) || 0
  const currentPage = Number(item?.current_page ?? extra?.current_page ?? 0) || 0
  const progressPercent = totalPages > 0 ? Math.min(100, Math.max(0, Math.round((currentPage / totalPages) * 100))) : 0
  const publisher = attr('publisher')
  const isbn = attr('isbn', 'isbn_13', 'isbn_10')
  const genre = attr('genre', 'category', 'subject')
  const format = attr('format', 'binding')
  const score = attr('score', 'rating')

  const statusVal = BOOK_STATUS_OPTIONS.some((o) => o.key === item?.progress) ? item.progress : 'unstarted'
  const { overview } = useMemo(() => parseSummaryParts(item), [item])
  const synopsis = (
    entity?.synopsis ||
    extra?.synopsis ||
    overview ||
    entity?.summary ||
    entity?.description ||
    lookupFields?.synopsis ||
    ''
  )

  // Hydrate sparse book records silently on mount using OpenLibrary/Google Books lookup
  useEffect(() => {
    setHydratedLookup(null)
    const title = String(item?.title || '').trim()
    if (!title || !api.lookupLibraryItem) return
    const needsLookup = !synopsis || !totalPages || !year || !(entity?.cover || entity?.poster || item?.thumbnail_url)
    if (!needsLookup) return
    let cancelled = false
    const query = isbn || (author ? `${title} ${author}` : title)
    api.lookupLibraryItem('book', query)
      .then((res) => {
        if (!cancelled && res && res.fields) {
          setHydratedLookup(res)
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [item?.id, item?.title, isbn, author, synopsis, totalPages, year, entity?.cover, entity?.poster, item?.thumbnail_url])

  const effectiveMediaItem = useMemo(() => {
    const cover = lookupFields?.cover || lookupFields?.poster
    if (!cover || item?.thumbnail_url || entity?.cover || entity?.poster) return item
    return {
      ...item,
      thumbnail_url: cover,
      entity: { ...entity, cover, poster: cover },
    }
  }, [item, entity, lookupFields])

  const hasCoverImage = Boolean(
    effectiveMediaItem?.thumbnail_url ||
    effectiveMediaItem?.thumbnailUrl ||
    effectiveMediaItem?.has_thumbnail ||
    effectiveMediaItem?.thumbnail_path ||
    entity?.poster ||
    entity?.cover ||
    extra?.poster ||
    extra?.cover
  )

  const highlights = useMemo(() => {
    const raw = normalizeArray(item?.highlights).length
      ? normalizeArray(item?.highlights)
      : normalizeArray(extra?.highlights)
    return raw.map((h) => (typeof h === 'string' ? { text: h, page: '' } : {
      text: h?.text || h?.quote || '',
      page: h?.page || '',
    })).filter((h) => h.text)
  }, [item?.highlights, extra?.highlights])

  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const entityActions = useMemo(() => [
    ...normalizeArray(entity?.actions),
    ...normalizeArray(extra?.actions),
    ...normalizeArray(lookupFields?.actions),
  ], [entity?.actions, extra?.actions, lookupFields?.actions])

  const storeLinks = useMemo(() => {
    const attached = [
      ...entityActions.map((a) => ({
        title: a?.label || getDomain(a?.url),
        url: a?.url || '',
        kind: String(a?.kind || '').toLowerCase(),
        subtitle: a?.kind === 'borrow' ? 'Borrow online' : a?.kind === 'preview' ? 'Preview edition' : 'Direct store link',
        badge: 'Direct',
      })),
      ...resources.map((r) => ({
        title: r?.title || r?.name || getDomain(r?.url),
        url: r?.url || '',
        kind: String(r?.type || '').toLowerCase(),
        subtitle: getDomain(r?.url) || 'Attached link',
        badge: 'Attached',
      })),
      ...harvestedLinks.map((r) => ({
        title: r?.title || getDomain(r?.url),
        url: r?.url || '',
        kind: String(r?.type || '').toLowerCase(),
        subtitle: getDomain(r?.url) || 'Referenced link',
        badge: 'Attached',
      })),
    ].filter((r) => r && /^https?:\/\//i.test(r.url))

    const seen = new Set()
    const directMatches = attached.filter((r) => {
      if (seen.has(r.url)) return false
      const text = `${r.kind} ${r.title} ${r.url}`.toLowerCase()
      const matchesMode = getMode === 'borrow'
        ? (r.kind === 'borrow' || /library|openlibrary|overdrive|libby|borrow|archive\.org|worldcat/.test(text))
        : getMode === 'audiobook'
          ? (r.kind === 'audiobook' || /audible|audiobook|libro\.fm|spotify/.test(text))
          : (r.kind === 'buy' || r.kind === 'preview' || /amazon|bookshop|barnes|indigo|flipkart|buy|store|goodreads|books\.google|play\.google/.test(text))
      if (!matchesMode) return false
      seen.add(r.url)
      return true
    })

    const searchLinks = buildBookSearchLinks(item?.title, author, isbn, getMode)
      .filter((s) => !seen.has(s.url))

    return [...directMatches, ...searchLinks]
  }, [entityActions, resources, harvestedLinks, getMode, item?.title, author, isbn])

  const linksCount = (item?.url ? 1 : 0) + Math.max(resources.length, harvestedLinks.length) + entityActions.length
  const notesCount = (item?.notes && String(item.notes).trim() ? 1 : 0) + highlights.length

  const detailRows = useMemo(() => [
    { label: 'Author', value: author },
    { label: 'Published', value: year },
    { label: 'Pages', value: totalPages ? String(totalPages) : '' },
    { label: 'Publisher', value: publisher },
    { label: 'ISBN', value: isbn },
    { label: 'Rating', value: score ? String(score) : '' },
  ], [author, year, totalPages, publisher, isbn, score])

  const handleSavePage = async (e) => {
    e.preventDefault()
    const nextTotal = parseInt(totalPagesInput, 10)
    const effectiveTotal = Number.isFinite(nextTotal) && nextTotal > 0 ? nextTotal : totalPages
    const num = Math.max(0, parseInt(pageInput, 10) || 0)
    const bounded = effectiveTotal > 0 ? Math.min(effectiveTotal, num) : num
    const patch = { current_page: bounded }
    if (effectiveTotal > 0 && effectiveTotal !== totalPages) {
      patch.extra_data = { ...extra, pages: effectiveTotal }
    }
    if (effectiveTotal > 0 && bounded >= effectiveTotal) {
      patch.progress = 'completed'
    } else if (bounded > 0 && statusVal === 'unstarted') {
      patch.progress = 'in_progress'
    }
    await patchItem(patch, `Updated to page ${bounded}`)
    setPageEditorMode(null)
  }

  const handleSaveSession = async (e) => {
    e.preventDefault()
    const delta = Math.max(1, parseInt(sessionDeltaInput, 10) || 0)
    if (!delta) return
    const nextPage = totalPages > 0 ? Math.min(totalPages, currentPage + delta) : currentPage + delta
    const patch = { current_page: nextPage }
    if (totalPages > 0 && nextPage >= totalPages) {
      patch.progress = 'completed'
    } else if (nextPage > 0 && statusVal === 'unstarted') {
      patch.progress = 'in_progress'
    }
    await patchItem(patch, `Logged +${delta} pages (page ${nextPage})`)
    setSessionDeltaInput('')
    setPageEditorMode(null)
  }

  const handleAddHighlight = async (e) => {
    e.preventDefault()
    const text = hlText.trim()
    if (!text) return
    const next = [...highlights, { text, page: hlPage.trim() }]
    await patchItem({ highlights: next }, 'Highlight added')
    setHlText('')
    setHlPage('')
    setAddingHighlight(false)
  }

  const metaLine = [author, year, totalPages ? `${totalPages} pages` : null].filter(Boolean).join(' · ')
  const genreChips = useMemo(() => {
    const raw = [genre, format].filter(Boolean).join(' · ')
    return raw
      .split(/\s*[·•,]\s*/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4)
  }, [genre, format])

  return (
    <PcDetailShell
      kindLabel="Book"
      item={item}
      backLabel={backLabel}
      onBack={onClose}
      onShare={handleShare}
      onOpenOriginal={handleOpenOriginal}
      sidebar={
        <PcDetailSidebar
          item={item}
          detailRows={detailRows}
          lists={lists}
          enriching={enriching}
          onEnrich={handleEnrich}
          onToggleFavorite={handleToggleFavorite}
          onDelete={handleDelete}
          onToggleCollection={handleToggleCollection}
          onSaveSynthetic={onSaveSynthetic}
          onToggleSyntheticChecked={onToggleSyntheticChecked}
        />
      }
    >
      {/* Book Hero */}
      <div className="pc-book-hero">
        <div className="pc-book-cover-stage">
          <div className={`pc-book-cover ${hasCoverImage ? 'has-img' : ''}`}>
            <PcItemMedia
              item={effectiveMediaItem}
              fallbackIcon="book"
              fallback={
                <div className="pc-book-cover-fallback">
                  <span className="pc-book-spine" />
                  <div className="pc-book-fallback-title">{item?.title || 'Untitled book'}</div>
                  {author && <div className="pc-book-fallback-author">{author}</div>}
                </div>
              }
            />
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: 28, lineHeight: '34px', fontWeight: 800, letterSpacing: '-0.03em' }}>
            {item?.title || 'Untitled book'}
          </h1>
          {metaLine && (
            <div style={{ marginTop: 6, fontSize: 14, color: 'var(--pc-mute)' }}>{metaLine}</div>
          )}
          {genreChips.length > 0 && (
            <div style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {genreChips.map((chip) => (
                <span key={chip} className="pc-badge">{chip}</span>
              ))}
            </div>
          )}

          <div style={{ marginTop: 20 }}>
            <div className="pc-mono" style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--pc-mute2)' }}>
              Your status
            </div>
            <div style={{ marginTop: 8 }}>
              <PcSegmentedControl
                options={BOOK_STATUS_OPTIONS}
                value={statusVal}
                width={340}
                onChange={(nextStatus) => patchItem({ progress: nextStatus }, 'Reading status updated')}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <PcTabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'links', label: 'Links', count: linksCount },
          { id: 'notes', label: 'Notes', count: notesCount },
        ]}
      />

      {activeTab === 'overview' && (
        <div>
          {/* Reading Progress (always accessible like Phone UI) */}
          <div className="pc-card">
            <div className="pc-card-head">
              <div className="pc-card-title">Progress</div>
              {totalPages > 0 && (
                <div style={{ fontSize: 13, color: 'var(--pc-blue-ink)', fontWeight: 700 }}>
                  {progressPercent}%
                </div>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 10 }}>
              <span style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em' }}>
                Page {currentPage}
              </span>
              {totalPages > 0 && (
                <span style={{ fontSize: 14, color: 'var(--pc-mute)', fontWeight: 500 }}>
                  of {totalPages}
                </span>
              )}
            </div>
            <div className="pc-progress-track">
              <div className="pc-progress-fill" style={{ width: `${progressPercent}%` }} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="pc-btn p"
                onClick={() => {
                  setPageInput(String(currentPage))
                  setTotalPagesInput(totalPages > 0 ? String(totalPages) : '')
                  setPageEditorMode((m) => (m === 'page' ? null : 'page'))
                }}
              >
                Update page
              </button>
              <button
                type="button"
                className="pc-btn s"
                onClick={() => {
                  setSessionDeltaInput('20')
                  setPageEditorMode((m) => (m === 'session' ? null : 'session'))
                }}
              >
                Log a session
              </button>
            </div>

            {pageEditorMode === 'page' && (
              <form onSubmit={handleSavePage} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--pc-line2)', flexWrap: 'wrap' }}>
                <input
                  type="number"
                  min={0}
                  max={totalPages || undefined}
                  autoFocus
                  className="pc-input"
                  style={{ width: 110 }}
                  placeholder="Current page"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                />
                {totalPages === 0 && (
                  <input
                    type="number"
                    min={1}
                    className="pc-input"
                    style={{ width: 130 }}
                    placeholder="Total pages (opt.)"
                    value={totalPagesInput}
                    onChange={(e) => setTotalPagesInput(e.target.value)}
                  />
                )}
                <button type="submit" className="pc-btn p">Save</button>
                <button type="button" className="pc-btn s" onClick={() => setPageEditorMode(null)}>
                  Cancel
                </button>
              </form>
            )}

            {pageEditorMode === 'session' && (
              <form onSubmit={handleSaveSession} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--pc-line2)', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, color: 'var(--pc-mute)' }}>Pages read:</span>
                <input
                  type="number"
                  min={1}
                  autoFocus
                  className="pc-input"
                  style={{ width: 100 }}
                  placeholder="e.g. 25"
                  value={sessionDeltaInput}
                  onChange={(e) => setSessionDeltaInput(e.target.value)}
                />
                <button type="submit" className="pc-btn p">Add pages</button>
                <button type="button" className="pc-btn s" onClick={() => setPageEditorMode(null)}>
                  Cancel
                </button>
              </form>
            )}
          </div>

          {/* Synopsis */}
          <div className="pc-section">
            <div className="pc-section-head">
              <h2 className="pc-section-title">Synopsis</h2>
              <button
                type="button"
                className="pc-btn g"
                disabled={enriching || isProcessing}
                style={{ height: 'auto', padding: 0, fontSize: 12.5, color: 'var(--pc-blue-ink)' }}
                onClick={handleEnrich}
              >
                {(enriching || isProcessing) ? 'Enriching…' : 'Re-enrich'}
              </button>
            </div>
            <div className="pc-card">
              {(enriching || isProcessing) && !synopsis ? (
                <div data-testid="pc-book-synopsis-skeleton" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="pc-shimmer" style={{ height: 13, width: '94%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '82%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '66%' }} />
                </div>
              ) : synopsis ? (
                <PcFormattedProse text={synopsis} />
              ) : (
                <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', color: 'var(--pc-mute)' }}>
                  No synopsis available yet.
                </p>
              )}
            </div>
          </div>

          {/* Highlights */}
          <div className="pc-section">
            <div className="pc-section-head">
              <h2 className="pc-section-title">Highlights</h2>
              <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
                {highlights.length}
              </span>
            </div>
            {highlights.length > 0 && (
              <div className="pc-highlights-grid">
                {highlights.map((h, i) => (
                  <div key={i} className="pc-highlight-card">
                    <div style={{ fontSize: 26, lineHeight: '18px', color: 'var(--pc-blue)', fontWeight: 800 }}>“</div>
                    <div style={{ fontSize: 14, lineHeight: '21px', fontWeight: 600 }}>{h.text}</div>
                    {h.page && (
                      <div className="pc-mono" style={{ marginTop: 6, fontSize: 11, color: 'var(--pc-mute)' }}>
                        PAGE {h.page}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div style={{ marginTop: 10 }}>
              {!addingHighlight ? (
                <button type="button" className="pc-btn t" onClick={() => setAddingHighlight(true)}>
                  <PcIcon name="plus" size={15} />
                  Add a highlight
                </button>
              ) : (
                <form onSubmit={handleAddHighlight} className="pc-card-compact" style={{ display: 'grid', gap: 10 }}>
                  <textarea
                    className="pc-textarea"
                    style={{ minHeight: 80 }}
                    placeholder="Quote or passage…"
                    value={hlText}
                    onChange={(e) => setHlText(e.target.value)}
                    required
                  />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      className="pc-input"
                      style={{ width: 120 }}
                      placeholder="Page (optional)"
                      value={hlPage}
                      onChange={(e) => setHlPage(e.target.value)}
                    />
                    <button type="submit" className="pc-btn p">Save highlight</button>
                    <button type="button" className="pc-btn s" onClick={() => setAddingHighlight(false)}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Where to get it */}
          <div className="pc-section">
            <div className="pc-section-head">
              <h2 className="pc-section-title">Where to get it</h2>
            </div>
            <div className="pc-card-compact">
              <div style={{ marginBottom: 14 }}>
                <PcSegmentedControl
                  options={GET_MODE_OPTIONS}
                  value={getMode}
                  width={320}
                  onChange={setGetMode}
                />
              </div>
              {storeLinks.length > 0 ? (
                <div className="pc-store-list">
                  {storeLinks.map((link, idx) => (
                    <div key={`${link.url}-${idx}`} className="pc-store-row">
                      <span className="pc-store-badge">
                        {(link.title || 'B').charAt(0).toUpperCase()}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="pc-clamp1" style={{ fontSize: 13.5, fontWeight: 600 }}>
                          {link.title || getDomain(link.url)}
                        </div>
                        {link.subtitle && (
                          <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                            {link.subtitle}
                          </div>
                        )}
                      </div>
                      {link.badge && (
                        <span className={`pc-badge ${link.badge === 'Direct' ? 'blue' : ''}`}>
                          {link.badge}
                        </span>
                      )}
                      <button
                        type="button"
                        className="pc-btn t"
                        style={{ height: 30 }}
                        onClick={() => window.open(link.url, '_blank', 'noopener,noreferrer')}
                      >
                        <PcIcon name="external" size={13} />
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--pc-mute)' }}>
                  Stores and libraries appear here once found.
                </div>
              )}
            </div>
          </div>

          {/* Saved from (matching Phone UI) */}
          {(item?.savedFrom || item?.url) && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Saved from</h2>
              </div>
              <button
                type="button"
                className="pc-saved-from-btn"
                onClick={() => {
                  if (item?.savedFrom && onClose) onClose()
                  else if (item?.url) handleOpenOriginal()
                }}
              >
                <span className="pc-link-icon" style={{ background: 'var(--pc-okbg)', color: 'var(--pc-ok)' }}>
                  <PcIcon name="link" size={15} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 600 }}>
                    {item?.savedFrom ? (item.savedFrom.title || 'Saved post') : (getDomain(item.url) || item.url)}
                  </div>
                  <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                    {item?.savedFrom
                      ? (item.savedFrom.url ? `Back to saved post · ${getDomain(item.savedFrom.url)}` : 'Back to saved post')
                      : 'Open the original source'}
                  </div>
                </div>
                <PcIcon name={item?.savedFrom ? 'back' : 'external'} size={15} />
              </button>
            </div>
          )}
        </div>
      )}

      {activeTab === 'links' && (
        <PcLinksTab
          item={item}
          harvestedLinks={harvestedLinks}
          onPatchItem={patchItem}
          toast={toast}
        />
      )}

      {activeTab === 'notes' && (
        <PcNotesTab item={item} onPatchItem={patchItem} />
      )}
    </PcDetailShell>
  )
}
