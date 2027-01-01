/* Note and checklist screen — library-revamp-design.md & Note.dc.html reference.
   Interactive note editing, checklists with progress bar, reminder toggling,
   and linked saves navigation. */

import { useState, useEffect, useMemo } from 'react'
import { motion, MotionConfig } from 'framer-motion'
import { copyText, openUrl } from '../../../api.js'
import { RealLinkIcon } from '../../linkIcons.jsx'
import { safeHttpUrl } from './entityDedup.js'
import { renderInlineMarkdown } from './GenerativeSummaryCard.jsx'
import './note.css'

const EASE = [0.16, 1, 0.3, 1]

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

function CheckIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

function PlusIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function BellIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 17V11a6 6 0 0112 0v6l1.5 2h-15zM10 21h4" />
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

const LINKED_PALETTES = ['#4C5A8A', '#2B3040', '#0C4A54', '#7A4A2B', '#3B5A45']

/**
 * Format relative edit time (e.g. "Edited just now", "Edited 2h ago")
 */
function formatEditedTime(dateVal) {
  if (!dateVal) return 'Edited just now'
  try {
    const d = new Date(dateVal)
    if (isNaN(d.getTime())) return 'Edited just now'
    const diffSec = Math.floor((Date.now() - d.getTime()) / 1000)
    if (diffSec < 60) return 'Edited just now'
    if (diffSec < 3600) return `Edited ${Math.floor(diffSec / 60)}m ago`
    if (diffSec < 86400) return `Edited ${Math.floor(diffSec / 3600)}h ago`
    return `Edited ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
  } catch {
    return 'Edited just now'
  }
}

export default function NoteChecklistScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onOpenLink,
  showToast,
  onSaveToLibrary,
  savedChildNote = null,
  savingToLibrary = false,
  onOpenSavedNote,
  onOpenParent,
  onBackToParent,
  onOpenLibraryItem,
}) {
  const [noteText, setNoteText] = useState(item?.notes || item?.text_content || '')
  const [editingNote, setEditingNote] = useState(false)
  const [saving, setSaving] = useState(false)
  const [addingItem, setAddingItem] = useState(false)
  const [newItemText, setNewItemText] = useState('')
  const [reminderSet, setReminderSet] = useState(Boolean(item?.reminder?.set || item?.reminder_at))

  useEffect(() => {
    setNoteText(item?.notes || item?.text_content || '')
    setEditingNote(false)
  }, [item?.id, item?.source_ref, item?.notes, item?.text_content])

  // Parse checklist items with sample fallback
  const parseChecklistFromItem = (src) => {
    if (Array.isArray(src?.checklist) && src.checklist.length > 0) {
      return src.checklist
    }
    if (typeof src?.checklist === 'string') {
      try {
        const parsed = JSON.parse(src.checklist)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      } catch {}
    }
    const raw = src?.notes || src?.text_content || ''
    const mdItems = []
    for (const line of raw.split('\n')) {
      const match = line.match(/^\s*[-*]\s*\[([ xX])\]\s*(.+)$/)
      if (match) {
        mdItems.push({ text: match[2].trim(), done: match[1].toLowerCase() === 'x' })
      }
    }
    return mdItems
  }

  const [checklist, setChecklist] = useState(() => parseChecklistFromItem(item))

  useEffect(() => {
    setChecklist(parseChecklistFromItem(item))
    setReminderSet(Boolean(item?.reminder?.set || item?.reminder_at))
  }, [item?.id, item?.source_ref, item?.checklist, item?.reminder, item?.reminder_at])

  // Tags
  const tags = useMemo(() => {
    if (Array.isArray(item?.tags) && item.tags.length > 0) return item.tags.filter(Boolean)
    if (typeof item?.tags === 'string' && item.tags.trim()) {
      return item.tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean)
    }
    return []
  }, [item?.tags])

  // Linked saves list
  const linkedSaves = useMemo(() => {
    if (Array.isArray(item?.linked_items) && item.linked_items.length > 0) {
      return item.linked_items
    }
    if (Array.isArray(resources) && resources.length > 0) {
      return resources.map((r, i) => ({
        id: r.id || i,
        title: r.name || r.title || 'Linked Save',
        kind: r.type || 'Article',
        url: r.url || null,
        bg: LINKED_PALETTES[i % LINKED_PALETTES.length],
      }))
    }
    return []
  }, [item?.linked_items, resources])

  const completedCount = checklist.filter((c) => c.done).length
  const totalCount = checklist.length
  const progressPercent = totalCount > 0 ? (completedCount / totalCount) * 100 : 0

  const handleToggleCheck = async (index) => {
    const next = checklist.map((c, i) => (i === index ? { ...c, done: !c.done } : c))
    setChecklist(next)
    try {
      await onUpdate?.({ checklist: next })
    } catch {
      showToast?.('Could not update checklist', 'error')
    }
  }

  const handleAddItem = async () => {
    const text = newItemText.trim()
    if (!text) {
      setAddingItem(false)
      return
    }
    const next = [...checklist, { text, done: false }]
    setChecklist(next)
    setNewItemText('')
    setAddingItem(false)
    try {
      await onUpdate?.({ checklist: next })
      showToast?.('Item added')
    } catch {
      showToast?.('Could not add item', 'error')
    }
  }

  const handleDeleteItem = async (e, index) => {
    e.stopPropagation()
    const next = checklist.filter((_, i) => i !== index)
    setChecklist(next)
    try {
      await onUpdate?.({ checklist: next })
      showToast?.('Item removed')
    } catch {
      showToast?.('Could not remove item', 'error')
    }
  }

  const handleSaveNotes = async () => {
    if (saving || noteText === (item?.notes || item?.text_content || '')) return
    setSaving(true)
    try {
      await onUpdate?.({ notes: noteText })
      showToast?.('Note saved')
    } catch {
      showToast?.('Could not save note', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleReminder = async () => {
    const next = !reminderSet
    setReminderSet(next)
    try {
      await onUpdate?.({
        reminder: { set: next, text: 'Remind me to book', time: next ? 'Tomorrow at 9:00 AM' : null },
      })
      showToast?.(next ? 'Reminder scheduled for tomorrow' : 'Reminder cleared')
    } catch {
      setReminderSet(!next)
      showToast?.('Could not update reminder', 'error')
    }
  }

  const handleLinkSave = () => {
    showToast?.('Linking existing save to note…')
  }

  const editedTimeStr = formatEditedTime(item?.updated_at || item?.created_at)

  const specEntries = useMemo(() => {
    const raw = item?.specs || item?.entity?.specs || item?.extra_data?.specs
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    return Object.entries(raw).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
  }, [item?.specs, item?.entity?.specs, item?.extra_data?.specs])

  const structuredLinks = useMemo(() => {
    const raw = item?.links || item?.entity?.links || item?.extra_data?.links
    if (Array.isArray(raw) && raw.length > 0) {
      return raw
        .map((l) => ({
          ...l,
          url: safeHttpUrl(l?.url) || null,
          search_url: safeHttpUrl(l?.search_url) || null,
        }))
        .filter((l) => l.url || l.search_url)
    }
    const safeUrl = safeHttpUrl(item?.url)
    if (safeUrl && item?.url_verified !== false && !/^https?:\/\/(?:www\.)?google\.com\/search\?/i.test(safeUrl)) {
      return [{ label: 'Source', url: safeUrl, url_verified: true }]
    }
    const safeSearch = safeHttpUrl(item?.search_url)
    if (safeSearch) {
      return [{ label: 'Web search', url: null, url_verified: false, search_url: safeSearch }]
    }
    return []
  }, [item?.links, item?.entity?.links, item?.extra_data?.links, item?.url, item?.url_verified, item?.search_url])

  const parentTitle = item?.savedFrom?.title || item?.extra_data?.parent_title || ''
  const parentUrl = safeHttpUrl(item?.savedFrom?.url || item?.extra_data?.parent_url)
  const parentItemId =
    item?.savedFrom?.id ||
    item?.extra_data?.parent_id ||
    item?.extra_data?.source_item_id ||
    item?.parent_id ||
    null
  const isSyntheticChild = Boolean(item?.synthetic || item?.savedFrom)

  const handleCopyLink = async (url) => {
    if (!url) return
    const ok = await copyText(url)
    showToast?.(ok ? 'Link copied' : 'Could not copy link', ok ? 'success' : 'error')
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="nt-root">
        {/* Title and tags header */}
        <Section delay={0.02} className="nt-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span className="nt-edited-badge">{editedTimeStr}</span>
            {item?.kind && item.kind !== 'note' && (
              <span
                style={{
                  padding: '2px 8px',
                  borderRadius: 8,
                  background: '#E4EDFC',
                  color: '#0A55C4',
                  fontSize: 11,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                }}
              >
                {item.kind}
              </span>
            )}
          </div>
          <h1 className="nt-title">{item?.title || 'Note'}</h1>
          {parentTitle && (
            <button
              type="button"
              onClick={() => {
                if (isSyntheticChild && (onBackToParent || onOpenParent)) {
                  ;(onBackToParent || onOpenParent)()
                } else if (parentItemId && onOpenLibraryItem) {
                  onOpenLibraryItem(parentItemId)
                } else if (parentUrl) {
                  onOpenLink?.(parentUrl)
                }
              }}
              style={{
                marginTop: 8,
                padding: '4px 10px',
                borderRadius: 10,
                border: 0,
                background: 'rgba(0,0,0,0.05)',
                color: '#3A3A3C',
                fontSize: 13,
                fontWeight: 600,
                cursor: (isSyntheticChild || parentUrl) ? 'pointer' : 'default',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                maxWidth: '100%',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                From: {parentTitle}
              </span>
            </button>
          )}
          {tags.length > 0 && (
            <div className="nt-tags">
              {tags.map((t) => (
                <span key={t} className="nt-tag">
                  #{t}
                </span>
              ))}
            </div>
          )}
        </Section>

        {/* 1-Tap Save to Library CTA for synthetic child notes */}
        {isSyntheticChild && (onSaveToLibrary || savedChildNote) && (
          <Section delay={0.04}>
            <div style={{ marginTop: 14 }}>
              {savedChildNote ? (
                <button
                  type="button"
                  onClick={() => onOpenSavedNote?.(savedChildNote)}
                  style={{
                    width: '100%',
                    height: 48,
                    borderRadius: 24,
                    border: '1px solid rgba(27,94,32,0.2)',
                    background: '#E8F5E9',
                    color: '#1B5E20',
                    fontSize: 15,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  Saved ✓ — View Note
                </button>
              ) : (
                <button
                  type="button"
                  disabled={savingToLibrary}
                  onClick={() => onSaveToLibrary?.(item)}
                  style={{
                    width: '100%',
                    height: 48,
                    borderRadius: 24,
                    border: 0,
                    background: '#0B5FD9',
                    color: '#fff',
                    fontSize: 16,
                    fontWeight: 700,
                    cursor: savingToLibrary ? 'default' : 'pointer',
                    opacity: savingToLibrary ? 0.7 : 1,
                    boxShadow: 'inset 0 1.5px 0 rgba(255,255,255,.45), 0 8px 20px rgba(11,95,217,.26)',
                  }}
                >
                  {savingToLibrary ? 'Saving to Library…' : 'Save to Library'}
                </button>
              )}
            </div>
          </Section>
        )}

        {/* Structured Specs & Compatibility Badges */}
        {specEntries.length > 0 && (
          <Section delay={0.05}>
            <div className="nt-section-header" style={{ marginBottom: 8 }}>
              <h2 className="nt-label">Specs & Compatibility</h2>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {specEntries.map(([k, v]) => (
                <div
                  key={k}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 12,
                    background: '#FFFFFF',
                    border: '1px solid rgba(0,0,0,0.06)',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
                    fontSize: 13,
                    color: 'var(--card)',
                  }}
                >
                  <span style={{ color: '#636366', fontWeight: 600 }}>{k}: </span>
                  <span style={{ fontWeight: 700 }}>{v}</span>
                </div>
              ))}
            </div>
          </Section>
        )}

        {/* Verified Direct Links & Web Search Shortcuts */}
        {structuredLinks.length > 0 && (
          <Section delay={0.055}>
            <div className="nt-section-header" style={{ marginBottom: 8 }}>
              <h2 className="nt-label">Links</h2>
            </div>
            <div className="nt-card" style={{ padding: '6px 14px', display: 'flex', flexDirection: 'column', gap: 2 }}>
              {structuredLinks.map((lnk, idx) => {
                const isVerified = Boolean(lnk.url && lnk.url_verified !== false)
                const targetUrl = isVerified ? lnk.url : lnk.search_url
                if (!targetUrl) return null
                return (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 0',
                      borderBottom: idx < structuredLinks.length - 1 ? '1px solid #ECECF0' : 'none',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                      <div style={{ flex: 'none', width: 32, height: 32, borderRadius: 9, background: '#F2F2F7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <RealLinkIcon url={targetUrl} size={18} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--card)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {isVerified ? (lnk.label || 'Official Link') : `Web search shortcut: ${lnk.label || 'Search'}`}
                        </div>
                        <div style={{ fontSize: 12, color: '#636366', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {targetUrl}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
                      <button
                        type="button"
                        onClick={() => handleCopyLink(targetUrl)}
                        style={{
                          height: 30,
                          padding: '0 10px',
                          borderRadius: 15,
                          border: '1px solid rgba(0,0,0,0.1)',
                          background: '#F5F5F7',
                          color: 'var(--card)',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => (onOpenLink ? onOpenLink(targetUrl) : openUrl(targetUrl))}
                        style={{
                          height: 30,
                          padding: '0 12px',
                          borderRadius: 15,
                          border: 0,
                          background: isVerified ? '#0B5FD9' : '#636366',
                          color: '#fff',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Open
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </Section>
        )}

        {/* Note Body Card (Rendered Markdown by default + Edit toggle) */}
        <Section delay={0.06}>
          <div className="nt-section-header" style={{ marginBottom: 8 }}>
            <h2 className="nt-label">Details</h2>
            <button
              type="button"
              onClick={() => {
                if (editingNote) handleSaveNotes()
                setEditingNote((v) => !v)
              }}
              style={{
                border: 0,
                background: 'transparent',
                color: '#0B5FD9',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                padding: '2px 6px',
              }}
            >
              {editingNote ? 'Done' : 'Edit'}
            </button>
          </div>
          <div className="nt-card nt-body-card">
            {isEnriching ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '6px 0' }}>
                <div className="libi-shimmer" style={{ height: 15, width: '92%', borderRadius: 7 }} />
                <div className="libi-shimmer" style={{ height: 15, width: '100%', borderRadius: 7 }} />
                <div className="libi-shimmer" style={{ height: 15, width: '76%', borderRadius: 7 }} />
              </div>
            ) : (editingNote || !noteText.trim()) ? (
              <textarea
                className="nt-body-textarea"
                rows={Math.max(4, Math.min(18, noteText.split('\n').length + 1))}
                placeholder="Start typing your note…"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                onBlur={handleSaveNotes}
              />
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  fontSize: 16,
                  lineHeight: '24px',
                  color: '#2c2c2e',
                  wordBreak: 'break-word',
                }}
              >
                {(() => {
                  let displayMd = noteText
                  if (specEntries.length > 0) {
                    displayMd = displayMd.replace(/###\s+Specs\s*&\s*Compatibility[\s\S]*?(?=\n###\s+|\nFrom:\s+|$)/i, '')
                  }
                  if (structuredLinks.length > 0) {
                    displayMd = displayMd.replace(/###\s+Links[\s\S]*?(?=\n###\s+|\nFrom:\s+|$)/i, '')
                  }
                  return displayMd.trim()
                })().split('\n').map((rawLine, idx) => {
                  const line = rawLine.trim()
                  if (!line) return <div key={idx} style={{ height: 4 }} />
                  const hMatch = line.match(/^#{1,4}\s+(.+)$/)
                  if (hMatch) {
                    return (
                      <h3
                        key={idx}
                        style={{
                          margin: idx === 0 ? '0 0 2px' : '10px 0 2px',
                          fontSize: 14,
                          fontWeight: 800,
                          letterSpacing: '0.03em',
                          textTransform: 'uppercase',
                          color: '#636366',
                        }}
                      >
                        {hMatch[1]}
                      </h3>
                    )
                  }
                  const mdLinkMatch = line.match(/^[-*]\s+\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/)
                  if (mdLinkMatch) {
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => (onOpenLink ? onOpenLink(mdLinkMatch[2]) : openUrl(mdLinkMatch[2]))}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '6px 10px',
                          borderRadius: 10,
                          border: '1px solid rgba(11,95,217,0.18)',
                          background: '#F5F9FF',
                          color: '#0B5FD9',
                          fontSize: 14,
                          fontWeight: 650,
                          cursor: 'pointer',
                          textAlign: 'left',
                          alignSelf: 'flex-start',
                        }}
                      >
                        <RealLinkIcon url={mdLinkMatch[2]} size={15} />
                        <span>{mdLinkMatch[1]} ↗</span>
                      </button>
                    )
                  }
                  const bulletMatch = line.match(/^[-*]\s+(.+)$/)
                  if (bulletMatch) {
                    return (
                      <div key={idx} style={{ display: 'flex', gap: 8, paddingLeft: 2 }}>
                        <span style={{ color: '#0B5FD9', fontWeight: 700 }}>•</span>
                        <span style={{ flex: 1 }}>{renderInlineMarkdown(bulletMatch[1])}</span>
                      </div>
                    )
                  }
                  return <p key={idx} style={{ margin: 0 }}>{renderInlineMarkdown(line)}</p>
                })}
              </div>
            )}
            {saving && <div className="nt-saving-indicator">Saving…</div>}
          </div>
        </Section>

        {/* Checklist Section */}
        <Section delay={0.1}>
          <div className="nt-section-header">
            <h2 className="nt-label">Checklist</h2>
            <span className="nt-counter">
              {completedCount} of {totalCount}
            </span>
          </div>

          {/* Progress bar */}
          <div className="nt-progress-track">
            <div
              className="nt-progress-bar"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* Checklist Card */}
          <div className="nt-card nt-checklist-card">
            {checklist.length > 0 ? (
              checklist.map((itemObj, i) => (
                <div
                  key={`${itemObj.text}-${i}`}
                  className="nt-check-item"
                  onClick={() => handleToggleCheck(i)}
                  role="checkbox"
                  aria-checked={itemObj.done}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault()
                      handleToggleCheck(i)
                    }
                  }}
                >
                  <div className={`nt-checkbox ${itemObj.done ? 'checked' : 'unchecked'}`}>
                    {itemObj.done && <CheckIcon />}
                  </div>
                  <span className={`nt-check-text ${itemObj.done ? 'checked' : 'unchecked'}`}>
                    {itemObj.text}
                  </span>
                  <button
                    type="button"
                    className="nt-check-delete"
                    aria-label={`Delete ${itemObj.text}`}
                    onClick={(e) => handleDeleteItem(e, i)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))
            ) : (
              <div style={{ padding: '16px 14px', fontSize: '13px', color: 'var(--text-tertiary)', textAlign: 'center' }}>
                No checklist items yet.
              </div>
            )}

            {/* Inline Add Item Input */}
            {addingItem ? (
              <div className="nt-add-input-row">
                <input
                  type="text"
                  autoFocus
                  className="nt-add-input"
                  placeholder="New checklist item…"
                  value={newItemText}
                  onChange={(e) => setNewItemText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddItem()
                    if (e.key === 'Escape') setAddingItem(false)
                  }}
                />
                <button
                  type="button"
                  className="nt-add-confirm-btn"
                  onClick={handleAddItem}
                >
                  Add
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="nt-add-btn"
                onClick={() => setAddingItem(true)}
              >
                <PlusIcon />
                <span>Add item</span>
              </button>
            )}
          </div>
        </Section>

        {/* Reminder Section */}
        <Section delay={0.14}>
          <h2 className="nt-label" style={{ margin: '26px 4px 12px' }}>
            Reminder
          </h2>
          <div className="nt-card nt-reminder-card">
            <div className="nt-reminder-icon">
              <BellIcon />
            </div>
            <div className="nt-reminder-body">
              <div className="nt-reminder-title">Remind me to book</div>
              <div className="nt-reminder-sub">
                {reminderSet ? 'Tomorrow at 9:00 AM' : 'Not set'}
              </div>
            </div>
            <button
              type="button"
              className="nt-reminder-action"
              onClick={handleToggleReminder}
            >
              {reminderSet ? 'Clear' : 'Set'}
            </button>
          </div>
        </Section>

        {/* Linked Saves Section */}
        <Section delay={0.18}>
          <div className="nt-section-header">
            <h2 className="nt-label">Linked saves</h2>
            <span className="nt-counter">{linkedSaves.length}</span>
          </div>

          {linkedSaves.length > 0 ? (
            <div className="nt-card nt-linked-card">
              {linkedSaves.map((save, i) => (
                <div
                  key={`${save.title}-${i}`}
                  className="nt-linked-item"
                  onClick={() => {
                    if (save.url && onOpenLink) {
                      onOpenLink(save.url)
                    } else {
                      showToast?.(`Opened linked save: ${save.title}`)
                    }
                  }}
                >
                  <div
                    className="nt-linked-thumb"
                    style={{ backgroundColor: save.bg || '#4C5A8A', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    {save.thumb ? (
                      <img src={save.thumb} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />
                    ) : save.url ? (
                      <RealLinkIcon url={save.url} explicitType={save.kind} size={20} />
                    ) : (
                      (save.title || 'L').charAt(0).toUpperCase()
                    )}
                  </div>
                  <div className="nt-linked-info">
                    <div className="nt-linked-title">{save.title}</div>
                    <div className="nt-linked-kind">{save.kind}</div>
                  </div>
                  <span className="nt-linked-arrow">
                    <ChevronRightIcon />
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 13, color: '#8E8E93', padding: '12px 4px' }}>
              No linked saves yet.
            </div>
          )}

          <button
            type="button"
            className="nt-link-btn"
            onClick={handleLinkSave}
          >
            <PlusIcon />
            <span>Link a save</span>
          </button>
        </Section>
      </div>
    </MotionConfig>
  )
}
