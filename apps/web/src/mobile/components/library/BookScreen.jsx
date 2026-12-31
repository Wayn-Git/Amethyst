/* Book detail screen — library-revamp-design.md section 8.9 & Book.dc.html reference.
   Wires real book metadata (author, pages, year, ISBN, publisher), reading progress,
   highlights quotes, store modes, tabs, and optimistic progress tracking. */

import { useState, useEffect, useMemo } from 'react'
import { motion, MotionConfig } from 'framer-motion'
import { openUrl } from '../../../api.js'
import { useItemThumbnail } from '../../thumbnailLoader.jsx'
import { RealLinkIcon } from '../../linkIcons.jsx'
import { statusLabelFor, canonicalKind } from './tokens.js'
import './book.css'

const EASE = [0.16, 1, 0.3, 1]
const PROGRESS_STEPS = [
  { key: 'unstarted', label: 'Want to read' },
  { key: 'in_progress', label: 'Reading' },
  { key: 'completed', label: 'Read' },
]

function Section({ delay = 0, className, children }) {
  return (
    <motion.section
      className={className}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: EASE, delay }}
    >
      {children}
    </motion.section>
  )
}

function ArrowUpRightIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17L17 7M9 7h8v8" />
    </svg>
  )
}

function ChevronRightIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  )
}

function LinkIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
    </svg>
  )
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return String(url || '')
  }
}

/**
 * Cover-on-paper hero + title block
 */
export function BookHeader({ item }) {
  const thumb = useItemThumbnail(item)
  if (!item) return null

  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}
  const attributes = {}
  for (const [key, value] of Object.entries(entity.attributes || {})) {
    const name = String(key).trim().toLowerCase()
    const text = String(value ?? '').trim()
    if (name && text) attributes[name] = text
  }
  const attr = (...keys) => {
    for (const key of keys) if (attributes[key]) return attributes[key]
    return null
  }

  const author = item.author || attr('author', 'authors', 'creator') || ''
  const year = attr('year', 'published', 'publication_year', 'publication_date', 'released') || ''
  const pages = attr('pages', 'page_count', 'number_of_pages', 'pages_count') || ''
  const metaLine = [author, year, pages ? `${pages} pages` : null].filter(Boolean).join(' · ')

  const chips = []
  const cat = item.category && String(item.category) !== 'book' ? item.category : attr('genre', 'genres') || ''
  if (cat) chips.push(cat)
  const format = attr('format', 'binding', 'edition') || ''
  if (format && !chips.includes(format)) chips.push(format)

  return (
    <>
      <Section delay={0.02}>
        <div className="bk-panel">
          {thumb ? (
            <img
              className="bk-book-img"
              src={thumb}
              alt={item.title || 'Book cover'}
              onError={(e) => { e.currentTarget.style.display = 'none' }}
            />
          ) : (
            <div className="bk-book">
              <span className="bk-spine" />
              <div className="bk-book-title">{item.title || 'The Quiet Shore'}</div>
              <div className="bk-book-author">{author}</div>
            </div>
          )}
        </div>
      </Section>

      <Section delay={0.05} className="bk-head">
        <h1 className="bk-title">{item.title || 'The Quiet Shore'}</h1>
        {metaLine ? <p className="bk-meta">{metaLine}</p> : null}
        {chips.length > 0 && (
          <div className="bk-chips">
            {chips.map((chip) => (
              <span key={chip} className="bk-chip">
                {chip}
              </span>
            ))}
          </div>
        )}
      </Section>
    </>
  )
}

export default function BookScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onOpenLink,
  onBackToParent,
  onReEnrich,
  showToast,
}) {
  const [activeTab, setActiveTab] = useState('overview')
  const [getMode, setGetMode] = useState('buy')
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notesText, setNotesText] = useState(item?.notes || '')

  // Reading progress state
  const [editingPage, setEditingPage] = useState(false)
  const [loggingSession, setLoggingSession] = useState(false)

  // Highlights state
  const [addingHighlight, setAddingHighlight] = useState(false)
  const [newQuoteText, setNewQuoteText] = useState('')
  const [newQuotePage, setNewQuotePage] = useState('')

  useEffect(() => {
    setNotesText(item?.notes || '')
  }, [item?.notes])

  if (!item) return null

  const kind = canonicalKind(item.kind || 'book')
  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}

  const attributes = {}
  for (const [key, value] of Object.entries(entity.attributes || {})) {
    const name = String(key).trim().toLowerCase()
    const text = String(value ?? '').trim()
    if (name && text) attributes[name] = text
  }
  const attr = (...keys) => {
    for (const key of keys) if (attributes[key]) return attributes[key]
    return null
  }

  const author = item.author || attr('author', 'authors', 'creator') || ''
  const year = attr('year', 'published', 'publication_year', 'publication_date') || ''
  const totalPagesNum = Number(attr('pages', 'page_count', 'number_of_pages') || 0)
  const totalPages = Number.isFinite(totalPagesNum) && totalPagesNum > 0 ? totalPagesNum : 0

  const initialCurrentPage = item.current_page != null ? Number(item.current_page) : 0
  const [currentPage, setCurrentPage] = useState(initialCurrentPage)
  const [tempPageInput, setTempPageInput] = useState(String(currentPage))

  const progressPercent = totalPages > 0 ? Math.min(100, Math.max(0, Math.round((currentPage / totalPages) * 100))) : 0

  // Highlights list
  const [highlights, setHighlights] = useState(() => {
    if (Array.isArray(item.highlights) && item.highlights.length > 0) {
      return item.highlights
    }
    return []
  })

  // Synopsis
  const synopsis = entity.synopsis || (typeof item.summary === 'string' ? item.summary.trim() : '') || ''

  // Details
  const publisher = attr('publisher') || ''
  const isbn = attr('isbn', 'isbn13', 'isbn10') || ''

  const kvDetails = [
    author ? { label: 'Author', value: author } : null,
    year ? { label: 'Published', value: year } : null,
    totalPages > 0 ? { label: 'Pages', value: String(totalPages) } : null,
    publisher ? { label: 'Publisher', value: publisher } : null,
    isbn ? { label: 'ISBN', value: isbn } : null,
  ].filter(Boolean)

  // Status state
  const canUpdate = Boolean(onUpdate && item?.id != null)
  const baseProgress = item.progress || 'in_progress'
  const progress = draft?.progress ?? baseProgress

  const patch = async (field, value, base, message) => {
    if (busy || !canUpdate) return
    setDraft((cur) => ({ ...cur, [field]: value }))
    setBusy(true)
    try {
      await onUpdate({ [field]: value })
    } catch (err) {
      setDraft((cur) => ({ ...cur, [field]: base }))
      showToast?.(`${message}: ${err.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleUpdatePage = async (pageVal) => {
    const num = parseInt(pageVal, 10)
    if (isNaN(num) || num < 0) return
    const bounded = Math.min(totalPages, num)
    setCurrentPage(bounded)
    setEditingPage(false)
    setLoggingSession(false)
    try {
      await onUpdate?.({ current_page: bounded })
      showToast?.(`Updated reading progress to page ${bounded}`)
    } catch {
      showToast?.('Could not save progress', 'error')
    }
  }

  const handleAddHighlight = async () => {
    const text = newQuoteText.trim()
    if (!text) return
    const page = newQuotePage.trim() || String(currentPage)
    const next = [...highlights, { text, page }]
    setHighlights(next)
    setNewQuoteText('')
    setNewQuotePage('')
    setAddingHighlight(false)
    try {
      await onUpdate?.({ highlights: next })
      showToast?.('Highlight added')
    } catch {
      showToast?.('Could not save highlight', 'error')
    }
  }

  const handleSaveNotes = async () => {
    if (busy || !canUpdate) return
    setBusy(true)
    try {
      await onUpdate({ notes: notesText })
      showToast?.('Notes saved')
    } catch (err) {
      showToast?.(`Could not save notes: ${err.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const linksCount = resources.length || (item.url ? 1 : 0)
  const notesCount = (item.notes && item.notes.trim()) ? 2 : 0

  return (
    <MotionConfig reducedMotion="user">
      <div className="bk-root">
        {/* Book Header with Paper Backdrop & Title */}
        <BookHeader item={item} />

        {/* Tab Strip: Overview, Links, Notes */}
        <Section delay={0.08}>
          <div className="bk-tabs" role="tablist" aria-label="Book navigation tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              className={`bk-tab-btn${activeTab === 'overview' ? ' active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'links'}
              className={`bk-tab-btn${activeTab === 'links' ? ' active' : ''}`}
              onClick={() => setActiveTab('links')}
            >
              Links
              <span className="bk-tab-badge">{linksCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'notes'}
              className={`bk-tab-btn${activeTab === 'notes' ? ' active' : ''}`}
              onClick={() => setActiveTab('notes')}
            >
              Notes
              <span className="bk-tab-badge">{notesCount}</span>
            </button>
          </div>
        </Section>

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <>
            {/* Status section */}
            <Section delay={0.11}>
              <h2 className="bk-label" style={{ marginTop: 18 }}>Your status</h2>
              <div className="bk-status-row" role="group" aria-label="Reading status">
                {PROGRESS_STEPS.map((step) => {
                  const on = progress === step.key
                  return (
                    <motion.button
                      key={step.key}
                      type="button"
                      className={`bk-st${on ? ' on' : ''}`}
                      aria-pressed={on}
                      disabled={busy || !canUpdate}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => patch('progress', step.key, baseProgress, 'Could not save status')}
                    >
                      {step.label}
                    </motion.button>
                  )
                })}
              </div>
            </Section>

            {/* Reading progress section */}
            {totalPages > 0 && (
              <Section delay={0.14}>
                <h2 className="bk-label">Progress</h2>
                <div className="bk-card bk-progress-card">
                  <div className="bk-progress-header">
                    <span className="bk-progress-page">
                      Page {currentPage}
                      <span className="bk-progress-of"> of {totalPages}</span>
                    </span>
                    <span className="bk-progress-percent">{progressPercent}%</span>
                  </div>

                  <div className="bk-progress-track">
                    <div
                      className="bk-progress-fill"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>

                  <div className="bk-progress-actions">
                    <motion.button
                      type="button"
                      className="bk-progress-btn-primary"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => {
                        setTempPageInput(String(currentPage))
                        setEditingPage(!editingPage)
                        setLoggingSession(false)
                      }}
                    >
                      Update page
                    </motion.button>
                    <motion.button
                      type="button"
                      className="bk-progress-btn-secondary"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => {
                        setTempPageInput(String(currentPage))
                        setLoggingSession(!loggingSession)
                        setEditingPage(false)
                      }}
                    >
                      Log a session
                    </motion.button>
                  </div>

                  {/* Inline page update input */}
                  {(editingPage || loggingSession) && (
                    <div className="bk-inline-editor">
                      <input
                        type="number"
                        autoFocus
                        className="bk-page-input"
                        placeholder={`Page number (max ${totalPages})`}
                        value={tempPageInput}
                        onChange={(e) => setTempPageInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleUpdatePage(tempPageInput)
                          if (e.key === 'Escape') {
                            setEditingPage(false)
                            setLoggingSession(false)
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="bk-page-save"
                        onClick={() => handleUpdatePage(tempPageInput)}
                      >
                        Save
                      </button>
                    </div>
                  )}
                </div>
              </Section>
            )}

            {/* Synopsis */}
            {((isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing') && !synopsis) ? (
              <Section delay={0.17}>
                <h2 className="bk-label">Synopsis</h2>
                <div className="bk-card bk-synopsis-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="libi-shimmer" style={{ height: 13, width: '94%', borderRadius: 6 }} />
                  <div className="libi-shimmer" style={{ height: 13, width: '82%', borderRadius: 6 }} />
                  <div className="libi-shimmer" style={{ height: 13, width: '66%', borderRadius: 6 }} />
                </div>
              </Section>
            ) : synopsis ? (
              <Section delay={0.17}>
                <h2 className="bk-label">Synopsis</h2>
                <div className="bk-card bk-synopsis-card">
                  <p>{synopsis}</p>
                </div>
              </Section>
            ) : null}

            {/* Highlights */}
            <Section delay={0.2}>
              <div className="bk-label">
                <span>Highlights</span>
                <span className="bk-label-counter">{highlights.length}</span>
              </div>

              <div className="bk-highlights-list">
                {highlights.map((h, i) => (
                  <div key={`${h.text}-${i}`} className="bk-highlight-card">
                    <span className="bk-highlight-icon">“</span>
                    <div className="bk-highlight-body">
                      <div className="bk-highlight-text">{h.text}</div>
                      <div className="bk-highlight-page">Page {h.page}</div>
                    </div>
                  </div>
                ))}

                {addingHighlight ? (
                  <div className="bk-add-highlight-form">
                    <textarea
                      autoFocus
                      rows={3}
                      className="bk-add-highlight-input"
                      placeholder="Quote or passage text…"
                      value={newQuoteText}
                      onChange={(e) => setNewQuoteText(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
                      <input
                        type="text"
                        className="bk-add-highlight-page"
                        placeholder="Page #"
                        value={newQuotePage}
                        onChange={(e) => setNewQuotePage(e.target.value)}
                      />
                      <button
                        type="button"
                        className="bk-add-highlight-confirm"
                        disabled={!newQuoteText.trim()}
                        onClick={handleAddHighlight}
                      >
                        Save Highlight
                      </button>
                    </div>
                  </div>
                ) : (
                  <motion.button
                    type="button"
                    className="bk-add-highlight-btn"
                    whileTap={{ scale: 0.985 }}
                    onClick={() => setAddingHighlight(true)}
                  >
                    Add a highlight
                  </motion.button>
                )}
              </div>
            </Section>

            {/* Where to get it */}
            <Section delay={0.23}>
              <h2 className="bk-label">Where to get it</h2>
              <div className="bk-card bk-get-card">
                <div className="bk-get-modes" role="group" aria-label="Book formats">
                  {[
                    { key: 'buy', label: 'Buy' },
                    { key: 'borrow', label: 'Borrow' },
                    { key: 'audiobook', label: 'Audiobook' },
                  ].map((m) => {
                    const on = getMode === m.key
                    return (
                      <button
                        key={m.key}
                        type="button"
                        className={`bk-get-mode-btn${on ? ' on' : ''}`}
                        onClick={() => setGetMode(m.key)}
                      >
                        {m.label}
                      </button>
                    )
                  })}
                </div>
                <div className="bk-get-sub">
                  Stores and libraries near you show up here once found.
                </div>
              </div>
            </Section>

            {/* Details */}
            <Section delay={0.26}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
                <h2 className="bk-label" style={{ margin: 0 }}>Details</h2>
                {typeof onReEnrich === 'function' ? (
                  <button
                    type="button"
                    onClick={() => onReEnrich()}
                    disabled={Boolean(isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 10px',
                      borderRadius: 999,
                      border: '1px solid rgba(128,128,128,0.22)',
                      background: 'transparent',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      opacity: (isEnriching || item?.is_enriching) ? 0.65 : 1,
                    }}
                  >
                    {(isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing') ? 'Enriching…' : 'Re-enrich'}
                  </button>
                ) : null}
              </div>
              <div className="bk-card bk-kv-card">
                {(isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing') ? (
                  [1, 2, 3].map((idx) => (
                    <div key={idx} className="bk-kv">
                      <span className="libi-shimmer" style={{ height: 12, width: 72, borderRadius: 5 }} />
                      <span className="libi-shimmer" style={{ height: 12, width: 120, borderRadius: 5 }} />
                    </div>
                  ))
                ) : (
                  kvDetails.map((row) => (
                    <div key={row.label} className="bk-kv">
                      <span className="bk-kv-k">{row.label}</span>
                      <span className="bk-kv-v">{row.value}</span>
                    </div>
                  ))
                )}
              </div>
            </Section>

            {/* Saved from */}
            {(() => {
              const handleOpenExternal = (url) => {
                if (!url) return
                if (onOpenLink) onOpenLink(url)
                else openUrl(url)
              }
              const savedFrom = item.savedFrom
              const canReturnToParent = Boolean(savedFrom && onBackToParent)
              const savedFromUrl =
                (savedFrom?.url && /^https?:\/\//i.test(savedFrom.url) ? savedFrom.url : null) ||
                (item.url && /^https?:\/\//i.test(item.url) ? item.url : null)
              if (!canReturnToParent && !savedFromUrl) return null
              const savedFromTitle = canReturnToParent
                ? String(savedFrom?.title || 'The post you saved')
                : hostOf(savedFromUrl)
              const savedFromSub = canReturnToParent
                ? (hostOf(savedFrom?.url) ? `Back to saved post · ${hostOf(savedFrom.url)}` : 'Back to saved post')
                : 'Open the original'
              return (
                <Section delay={0.29}>
                  <h2 className="bk-label">Saved from</h2>
                  <motion.button
                    type="button"
                    className="bk-card bk-source-card"
                    whileTap={{ scale: 0.985 }}
                    onClick={() => {
                      if (canReturnToParent) {
                        onBackToParent()
                      } else if (savedFromUrl) {
                        handleOpenExternal(savedFromUrl)
                      }
                    }}
                  >
                    <span className="bk-source-ic">
                      <LinkIcon />
                    </span>
                    <span className="bk-row-body">
                      <span className="bk-source-title">{savedFromTitle}</span>
                      <span className="bk-source-sub">{savedFromSub}</span>
                    </span>
                    <span className="bk-row-arrow">
                      <ChevronRightIcon />
                    </span>
                  </motion.button>
                </Section>
              )
            })()}
          </>
        )}

        {/* TAB 2: LINKS */}
        {activeTab === 'links' && (
          <Section delay={0.06}>
            <div className="bk-links-list">
              {resources.length > 0 ? (
                resources.map((res, i) => (
                  <motion.button
                    key={`${res.url || res.name}-${i}`}
                    type="button"
                    className="bk-card bk-link-card"
                    whileTap={{ scale: 0.985 }}
                    onClick={() => {
                      if (!res.url) return
                      if (onOpenLink) onOpenLink(res.url)
                      else openUrl(res.url)
                    }}
                  >
                    <span className="bk-link-icon">
                      <RealLinkIcon url={res.url} explicitType={res.type || 'book'} size={20} />
                    </span>
                    <span className="bk-row-body">
                      <span className="bk-link-name">{res.name || res.title || 'Resource'}</span>
                      {res.detail ? <span className="bk-link-detail">{res.detail}</span> : null}
                    </span>
                    <span className="bk-row-arrow">
                      <ArrowUpRightIcon />
                    </span>
                  </motion.button>
                ))
              ) : (
                <motion.button
                  type="button"
                  className="bk-card bk-link-card"
                  whileTap={{ scale: 0.985 }}
                  onClick={() => {
                    if (!item.url) return
                    if (onOpenLink) onOpenLink(item.url)
                    else openUrl(item.url)
                  }}
                >
                  <span className="bk-link-icon">
                    <RealLinkIcon url={item.url} explicitType="book" size={20} />
                  </span>
                  <span className="bk-row-body">
                    <span className="bk-link-name">{item.title || 'Original Link'}</span>
                    <span className="bk-link-detail">{item.url || 'No URL available'}</span>
                  </span>
                  <span className="bk-row-arrow">
                    <ArrowUpRightIcon />
                  </span>
                </motion.button>
              )}
            </div>
          </Section>
        )}

        {/* TAB 3: NOTES */}
        {activeTab === 'notes' && (
          <Section delay={0.06}>
            <div className="bk-card bk-notes-card">
              <label htmlFor="bk-notes-input" style={{ fontSize: 15, fontWeight: 650, color: 'var(--card)' }}>
                Your Reading Notes
              </label>
              <textarea
                id="bk-notes-input"
                className="bk-notes-input"
                placeholder="Add quotes, reflections, or chapter summaries…"
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                disabled={busy || !canUpdate}
              />
              <button
                type="button"
                className="bk-notes-save-btn"
                disabled={busy || !canUpdate || notesText === (item.notes || '')}
                onClick={handleSaveNotes}
              >
                {busy ? 'Saving…' : 'Save Notes'}
              </button>
            </div>
          </Section>
        )}
      </div>
    </MotionConfig>
  )
}
