/* Note and checklist screen — library-revamp-design.md & Note.dc.html reference.
   Interactive note editing, checklists with progress bar, reminder toggling,
   and linked saves navigation. */

import { useState, useEffect, useMemo } from 'react'
import { motion, MotionConfig } from 'framer-motion'
import { RealLinkIcon } from '../../linkIcons.jsx'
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
  onUpdate,
  onOpenLink,
  showToast,
}) {
  const [noteText, setNoteText] = useState(item?.notes || item?.text_content || '')
  const [saving, setSaving] = useState(false)
  const [addingItem, setAddingItem] = useState(false)
  const [newItemText, setNewItemText] = useState('')
  const [reminderSet, setReminderSet] = useState(Boolean(item?.reminder?.set || item?.reminder_at))

  useEffect(() => {
    setNoteText(item?.notes || item?.text_content || '')
  }, [item?.notes, item?.text_content])

  // Parse checklist items with sample fallback
  const [checklist, setChecklist] = useState(() => {
    if (Array.isArray(item?.checklist) && item.checklist.length > 0) {
      return item.checklist
    }
    if (typeof item?.checklist === 'string') {
      try {
        const parsed = JSON.parse(item.checklist)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      } catch {}
    }
    // Check if markdown has checkbox list items
    const raw = item?.notes || item?.text_content || ''
    const mdItems = []
    const lines = raw.split('\n')
    for (const line of lines) {
      const match = line.match(/^\s*[-*]\s*\[([ xX])\]\s*(.+)$/)
      if (match) {
        mdItems.push({ text: match[2].trim(), done: match[1].toLowerCase() === 'x' })
      }
    }
    if (mdItems.length > 0) return mdItems

    return []
  })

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

  return (
    <MotionConfig reducedMotion="user">
      <div className="nt-root">
        {/* Title and tags header */}
        <Section delay={0.02} className="nt-header">
          <span className="nt-edited-badge">{editedTimeStr}</span>
          <h1 className="nt-title">{item?.title || 'Note'}</h1>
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

        {/* Note Body Card */}
        <Section delay={0.06}>
          <div className="nt-card nt-body-card">
            <textarea
              className="nt-body-textarea"
              placeholder="Start typing your note…"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onBlur={handleSaveNotes}
            />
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
              <div style={{ padding: '16px 14px', fontSize: '13px', color: 'var(--text-tertiary, #8E8D92)', textAlign: 'center' }}>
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
