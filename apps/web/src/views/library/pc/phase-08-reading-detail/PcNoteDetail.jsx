import React, { useState, useMemo, useEffect } from 'react'
import { formatDisplayDate } from '../../dateUtils.js'
import { getDomain } from '../../LibraryCard.jsx'
import {
  PcIcon,
  PcLinkFavicon,
  PcDetailShell,
  PcDetailSidebar,
  PcFormattedProse,
  PcItemMedia,
  usePcDetailItem,
  normalizeArray,
  normalizeEntity,
  normalizeExtraData,
  buildCuratedLinks,
  formatSavedDate,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import { getLinkPlatform } from '../../../../mobile/linkIcons.jsx'
import './pc-reading-detail.css'

export default function PcNoteDetail({
  item: initialItem,
  backLabel,
  savedNotesByRef = null,
  savedSourceRefs = null,
  onClose,
  onUpdate,
  onDelete,
  onSaveSynthetic,
  onOpenParentItem,
  onOpenSavedNote,
  toast,
}) {
  const {
    item,
    harvestedLinks,
    lists,
    enriching,
    patchItem,
    handleEnrich,
    handleToggleFavorite,
    handleDelete,
    handleShare,
    handleOpenOriginal,
    handleToggleCollection,
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose, toast })

  const extra = useMemo(() => normalizeExtraData(item), [item])
  const entity = useMemo(() => normalizeEntity(item), [item])
  const lowKind = String(item?.kind || item?.category || 'note').toLowerCase()
  const isToolOrEntityPage = Boolean(
    item?.synthetic || ['tool', 'app', 'software', 'website', 'repo', 'library', 'mod', 'shader', 'plugin', 'framework'].includes(lowKind)
  )
  const entityActions = useMemo(() => normalizeArray(entity?.actions), [entity?.actions])
  const entityAttributes = useMemo(
    () => (entity?.attributes && typeof entity.attributes === 'object' ? Object.entries(entity.attributes) : []),
    [entity?.attributes]
  )
  const structuredSpecs = useMemo(() => {
    const raw = normalizeArray(item?.specs).length
      ? normalizeArray(item?.specs)
      : normalizeArray(extra?.specs).length
        ? normalizeArray(extra?.specs)
        : normalizeArray(entity?.specs)
    return raw.map((s) => String(s || '').trim()).filter(Boolean)
  }, [item?.specs, extra?.specs, entity?.specs])
  const sourceExcerpt = useMemo(
    () => String(item?.source_excerpt || extra?.source_excerpt || entity?.source_excerpt || '').trim(),
    [item?.source_excerpt, extra?.source_excerpt, entity?.source_excerpt]
  )
  const parentTitle = item?.savedFrom?.title || extra?.parent_title || ''
  const parentId = item?.savedFrom?.id || item?.parentId || extra?.parent_id || null
  const parentUrl = item?.savedFrom?.url || extra?.parent_url || ''
  const entitySourceRef = item?.source_ref || extra?.source_ref || ''
  const existingSavedNote = entitySourceRef && savedNotesByRef?.get ? savedNotesByRef.get(entitySourceRef) : null
  const isAlreadySavedNote = Boolean(
    item?.saved_item_id || existingSavedNote || (entitySourceRef && savedSourceRefs?.has?.(entitySourceRef))
  )
  const resolvedInitialBody = useMemo(() => {
    const rawNotes = String(item?.notes || '').trim()
    const rawContent = String(item?.text_content || '').trim()
    const rawSynopsis = String(entity?.synopsis || entity?.summary || entity?.description || '').trim()
    const rawSummary = String(item?.summary || '').trim()
    if (rawNotes && !/^selection from\s+/i.test(rawNotes)) return rawNotes
    if (isToolOrEntityPage && (rawSynopsis || rawSummary)) return rawSynopsis || rawSummary
    if (rawContent) return rawContent
    const contentFile = String(item?.content || '')
      .replace(/^#\s*[^\n]+\n+/, '')
      .replace(/\n---\n_personal notes are preserved[\s\S]*$/i, '')
      .trim()
    if (contentFile) return contentFile
    return rawSummary || rawSynopsis || rawNotes
  }, [entity?.synopsis, entity?.summary, entity?.description, isToolOrEntityPage, item?.notes, item?.text_content, item?.summary, item?.content])

  const [editingBody, setEditingBody] = useState(false)
  const [bodyText, setBodyText] = useState(resolvedInitialBody)
  const [addingItem, setAddingItem] = useState(false)
  const [newCheckText, setNewCheckText] = useState('')
  const [addingTag, setAddingTag] = useState(false)
  const [newTag, setNewTag] = useState('')
  const [editingReminder, setEditingReminder] = useState(false)
  const [remindAtInput, setRemindAtInput] = useState(item?.remind_at || '')
  const [remindActionInput, setRemindActionInput] = useState(item?.remind_action || '')

  useEffect(() => {
    setBodyText(resolvedInitialBody)
    setRemindAtInput(item?.remind_at || '')
    setRemindActionInput(item?.remind_action || '')
  }, [item?.id, resolvedInitialBody, item?.remind_at, item?.remind_action])

  const checklist = useMemo(() => {
    const raw = normalizeArray(item?.checklist).length
      ? normalizeArray(item?.checklist)
      : normalizeArray(extra?.checklist)
    return raw.map((c) => (typeof c === 'string' ? { text: c, done: false } : {
      text: c?.text || c?.label || '',
      done: Boolean(c?.done || c?.checked),
    })).filter((c) => c.text)
  }, [item?.checklist, extra?.checklist])

  const tags = useMemo(() => normalizeArray(item?.tags).map(String).filter(Boolean), [item?.tags])
  const linkedSaves = useMemo(() => {
    const explicitLinks = normalizeArray(item?.links).length
      ? normalizeArray(item?.links)
      : normalizeArray(extra?.links).length
        ? normalizeArray(extra?.links)
        : normalizeArray(entity?.links)
    const rawSaved = normalizeArray(item?.linked_saves).length
      ? normalizeArray(item?.linked_saves)
      : normalizeArray(extra?.linked_saves)
    if (explicitLinks.length > 0) {
      const normalizedExplicit = explicitLinks
        .filter((l) => l && (l.url || l.search_url))
        .map((l) => ({
          title: l.label || l.title || getDomain(l.url || l.search_url) || 'Open link',
          url: l.url || l.search_url,
          type: l.type || l.kind || lowKind || 'link',
          description: l.url_verified === false ? 'Search link' : getDomain(l.url || l.search_url),
        }))
      if (normalizedExplicit.length > 0) return normalizedExplicit
    }
    if (rawSaved.length > 0) return rawSaved
    return buildCuratedLinks(item, harvestedLinks)
  }, [item, extra?.links, extra?.linked_saves, entity?.links, harvestedLinks, lowKind])

  const doneCount = checklist.filter((c) => c.done).length
  const editedLabel = formatSavedDate(item)

  const handleToggleCheck = async (idx) => {
    const next = checklist.map((c, i) => (i === idx ? { ...c, done: !c.done } : c))
    await patchItem({ checklist: next })
  }

  const handleAddCheck = async (e) => {
    e.preventDefault()
    const text = newCheckText.trim()
    if (!text) return
    const next = [...checklist, { text, done: false }]
    await patchItem({ checklist: next }, 'Checklist item added')
    setNewCheckText('')
    setAddingItem(false)
  }

  const handleSaveBody = async () => {
    await patchItem({ notes: bodyText }, 'Note saved')
    setEditingBody(false)
  }

  const handleAddTag = async (e) => {
    e.preventDefault()
    const clean = newTag.trim().replace(/^#/, '')
    if (clean && !tags.includes(clean)) {
      await patchItem({ tags: [...tags, clean] }, 'Tag added')
    }
    setNewTag('')
    setAddingTag(false)
  }

  const handleSaveReminder = async (e) => {
    e.preventDefault()
    await patchItem({
      remind_at: remindAtInput || null,
      remind_action: remindActionInput.trim() || null,
    }, 'Reminder updated')
    setEditingReminder(false)
  }

  const reminderCard = (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">Reminder</div>
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--pc-mute)' }}>
        {item?.remind_action || 'Remind me'}
      </div>
      {!editingReminder ? (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
          <span style={{ fontWeight: 600, fontSize: 13.5 }}>
            {item?.remind_at ? formatDisplayDate(item.remind_at) : 'Not set'}
          </span>
          <button type="button" className="pc-btn t" onClick={() => setEditingReminder(true)}>
            <PcIcon name="bell" size={15} />
            {item?.remind_at ? 'Edit' : 'Set'}
          </button>
        </div>
      ) : (
        <form onSubmit={handleSaveReminder} style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          <input
            type="text"
            className="pc-input"
            placeholder="Reminder note"
            value={remindActionInput}
            onChange={(e) => setRemindActionInput(e.target.value)}
          />
          <input
            type="datetime-local"
            className="pc-input"
            value={remindAtInput ? String(remindAtInput).slice(0, 16) : ''}
            onChange={(e) => setRemindAtInput(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="pc-btn p" style={{ height: 30 }}>Save</button>
            <button
              type="button"
              className="pc-btn s"
              style={{ height: 30 }}
              onClick={() => setEditingReminder(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  )

  const linkedSavesCard = linkedSaves.length > 0 ? (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">Linked saves</div>
        <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{linkedSaves.length}</div>
      </div>
      {linkedSaves.map((ls, idx) => {
        const cleanUrl = String(ls.url || '').trim()
        const isSearchStub = /^https?:\/\/(?:www\.)?google\.com\/search\?/i.test(cleanUrl)
        const displayLabel = isSearchStub
          ? (ls.title || 'Reference')
          : (ls.title && ls.title !== cleanUrl ? ls.title : (getDomain(cleanUrl) || cleanUrl))
        const domain = !isSearchStub ? getDomain(cleanUrl) : ''
        const canOpen = Boolean(cleanUrl && !isSearchStub)
        const plat = getLinkPlatform(canOpen ? cleanUrl : '', ls.type || ls.kind, displayLabel)
        return (
          <div
            key={idx}
            role={canOpen ? 'button' : undefined}
            tabIndex={canOpen ? 0 : undefined}
            onClick={canOpen ? () => window.open(cleanUrl, '_blank', 'noopener,noreferrer') : undefined}
            onKeyDown={canOpen ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                window.open(cleanUrl, '_blank', 'noopener,noreferrer')
              }
            } : undefined}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              minHeight: 50,
              padding: '6px 0',
              minWidth: 0,
              cursor: canOpen ? 'pointer' : 'default',
              borderBottom: idx < linkedSaves.length - 1 ? '1px solid var(--pc-line2)' : 'none',
            }}
          >
            <span
              className="pc-link-icon"
              style={{ width: 34, height: 34, borderRadius: 10, background: plat.iconBg || 'var(--pc-surf3)' }}
            >
              <PcLinkFavicon url={canOpen ? cleanUrl : ''} title={displayLabel} explicitType={ls.type || ls.kind} size={18} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="pc-clamp1" style={{ fontSize: 13, fontWeight: 650 }}>
                {displayLabel}
              </div>
              {domain && (
                <div className="pc-clamp1" style={{ fontSize: 11.5, color: 'var(--pc-mute)' }}>
                  {domain}
                </div>
              )}
            </div>
            <span className="pc-badge pc-kind-pill" style={{ flex: 'none' }}>
              {ls.type || ls.kind || plat.badgeText || 'Link'}
            </span>
          </div>
        )
      })}
    </div>
  ) : null

  const formattedKindLabel = lowKind && lowKind !== 'note'
    ? lowKind.charAt(0).toUpperCase() + lowKind.slice(1)
    : 'Note'

  const detailRows = useMemo(() => [
    ...(isToolOrEntityPage ? [{ label: 'Type', value: formattedKindLabel }] : []),
    ...(entity?.subtitle ? [{ label: 'Info', value: entity.subtitle }] : []),
    ...entityAttributes.map(([k, v]) => ({
      label: k,
      value: Array.isArray(v) ? v.join(', ') : String(v ?? ''),
    })),
    ...(item?.url ? [{ label: 'Source', value: getDomain(item.url) }] : []),
  ], [isToolOrEntityPage, formattedKindLabel, entity?.subtitle, entityAttributes, item?.url])

  return (
    <PcDetailShell
      kindLabel={formattedKindLabel}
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
          showCollections={normalizeArray(item?.lists).length > 0}
          onEnrich={handleEnrich}
          onToggleFavorite={handleToggleFavorite}
          onDelete={handleDelete}
          onToggleCollection={handleToggleCollection}
          onSaveSynthetic={onSaveSynthetic}
          extraCardsBefore={
            <>
              {!isToolOrEntityPage && reminderCard}
              {!isToolOrEntityPage && linkedSavesCard}
            </>
          }
        />
      }
    >
      {isToolOrEntityPage && (item?.thumbnail_url || entity?.poster) ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            marginBottom: 18,
            padding: 16,
            borderRadius: 14,
            background: 'var(--pc-surf)',
            border: '1px solid var(--pc-line)',
          }}
        >
          <div
            style={{
              width: 84,
              height: 84,
              borderRadius: 12,
              overflow: 'hidden',
              background: 'var(--pc-surf2)',
              border: '1px solid var(--pc-line)',
              flex: 'none',
            }}
          >
            <PcItemMedia
              item={item}
              fallbackIcon="link"
              enableCarousel={false}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-blue-ink)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              {formattedKindLabel}
            </div>
            <h1 style={{ margin: '4px 0 0', fontSize: 26, fontWeight: 800, letterSpacing: '-0.03em' }}>
              {item?.title || 'Untitled item'}
            </h1>
            {entity?.subtitle && (
              <div style={{ fontSize: 13.5, color: 'var(--pc-mute)', marginTop: 4 }}>
                {entity.subtitle}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {parentTitle && (item?.synthetic || parentId) && (
            <button
              type="button"
              className="pc-badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                marginBottom: 10,
                cursor: 'pointer',
                color: 'var(--pc-blue-ink)',
                border: '1px solid var(--pc-line)',
                background: 'var(--pc-surf2)',
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
              }}
              onClick={() => {
                if (item?.synthetic) {
                  onClose?.()
                } else if (parentId && onOpenParentItem) {
                  onOpenParentItem(parentId, parentUrl)
                }
              }}
            >
              <PcIcon name="back" size={12} />
              <span>From: {parentTitle}</span>
            </button>
          )}
          <div className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute2)', textTransform: 'uppercase' }}>
            {editedLabel ? `EDITED ${editedLabel}` : formattedKindLabel.toUpperCase()}
          </div>

          <h1 style={{ margin: '8px 0 0', fontSize: 30, fontWeight: 800, letterSpacing: '-0.035em' }}>
            {item?.title || 'Untitled note'}
          </h1>
          {entity?.subtitle && (
            <div style={{ fontSize: 14, color: 'var(--pc-mute)', marginTop: 6 }}>
              {entity.subtitle}
            </div>
          )}
        </>
      )}

      {isToolOrEntityPage && (entityActions.length > 0 || item?.url || onSaveSynthetic) && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
          {entityActions.map((act, idx) => (
            act?.url ? (
              <button
                key={`${act.url}-${idx}`}
                type="button"
                className={idx === 0 ? 'pc-btn p' : 'pc-btn s'}
                onClick={() => window.open(act.url, '_blank', 'noopener,noreferrer')}
              >
                <PcIcon name="external" size={14} />
                {act.label || getDomain(act.url) || 'Open'}
              </button>
            ) : null
          ))}
          {entityActions.length === 0 && item?.url && (
            <button
              type="button"
              className="pc-btn p"
              onClick={() => window.open(item.url, '_blank', 'noopener,noreferrer')}
            >
              <PcIcon name="external" size={14} />
              Open on {getDomain(item.url) || 'Source'}
            </button>
          )}
          {onSaveSynthetic && (
            <button
              type="button"
              className={isAlreadySavedNote ? 'pc-btn s' : 'pc-btn p'}
              onClick={() => {
                if (existingSavedNote && onOpenSavedNote) {
                  onOpenSavedNote(existingSavedNote)
                } else if (!isAlreadySavedNote) {
                  onSaveSynthetic()
                }
              }}
            >
              <PcIcon name={isAlreadySavedNote ? 'check' : 'plus'} size={14} />
              {existingSavedNote ? 'Saved ✓ — View Note' : isAlreadySavedNote ? 'Saved ✓' : 'Save to Library'}
            </button>
          )}
        </div>
      )}

      {structuredSpecs.length > 0 && (
        <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          {structuredSpecs.map((spec, spIdx) => (
            <span
              key={spIdx}
              className="pc-badge pc-mono"
              style={{ fontSize: 11.5, color: 'var(--pc-ink)', background: 'var(--pc-surf2)' }}
            >
              {spec}
            </span>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {tags.map((t) => (
          <span key={t} className="pc-tag-chip pc-mono">
            <span style={{ color: 'var(--pc-blue-ink)' }}>#</span>
            <span>{t}</span>
          </span>
        ))}
        {!addingTag ? (
          <button type="button" className="pc-tag-add pc-mono" onClick={() => setAddingTag(true)}>
            + Tag
          </button>
        ) : (
          <form onSubmit={handleAddTag} style={{ display: 'inline-flex', gap: 6 }}>
            <input
              type="text"
              autoFocus
              className="pc-input"
              style={{ height: 22, width: 110, fontSize: 11.5 }}
              placeholder="tag"
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
            />
            <button type="submit" className="pc-tag-add pc-mono">Add</button>
          </form>
        )}
      </div>

      {isToolOrEntityPage ? (
        <>
          {resolvedInitialBody && (
            <div className="pc-card" style={{ marginTop: 18 }}>
              <div className="pc-card-head">
                <div className="pc-card-title">About</div>
              </div>
              <PcFormattedProse text={resolvedInitialBody} />
            </div>
          )}

          {sourceExcerpt && (
            <div
              className="pc-card"
              style={{
                marginTop: 14,
                borderLeft: '3px solid var(--pc-blue-ink)',
                background: 'var(--pc-surf2)',
              }}
            >
              <div className="pc-mono" style={{ fontSize: 10.5, color: 'var(--pc-mute2)', textTransform: 'uppercase', marginBottom: 6 }}>
                Mentioned in source
              </div>
              <div style={{ fontSize: 13.5, lineHeight: '20px', color: 'var(--pc-ink)', fontStyle: 'italic' }}>
                “{sourceExcerpt}”
              </div>
            </div>
          )}

          {linkedSaves.length > 0 && (
            <div className="pc-section" style={{ marginTop: 22 }}>
              <div className="pc-section-head">
                <h2 className="pc-section-title">Links & resources</h2>
                <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
                  {linkedSaves.length}
                </span>
              </div>
              <div className="pc-card pc-links-card">
                {linkedSaves.map((ls, idx) => {
                  const plat = getLinkPlatform(ls.url, ls.type, ls.title || '')
                  return (
                    <div
                      key={`${ls.url || ls.title}-${idx}`}
                      role={ls.url ? 'button' : undefined}
                      tabIndex={ls.url ? 0 : undefined}
                      className={`pc-link-row ${ls.url ? 'is-clickable' : ''}`}
                      onClick={() => ls.url && window.open(ls.url, '_blank', 'noopener,noreferrer')}
                      onKeyDown={(e) => {
                        if (ls.url && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          window.open(ls.url, '_blank', 'noopener,noreferrer')
                        }
                      }}
                    >
                      <span className="pc-link-icon" style={{ background: plat.iconBg || 'var(--pc-surf3)' }}>
                        <PcLinkFavicon url={ls.url} title={ls.title} explicitType={ls.type} size={22} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 650 }}>
                          {ls.title}
                        </div>
                        {ls.description && (
                          <div className="pc-clamp1" style={{ fontSize: 12.5, color: 'var(--pc-mute)', marginTop: 2 }}>
                            {ls.description}
                          </div>
                        )}
                      </div>
                      <span className="pc-badge pc-kind-pill">
                        {plat.badgeText || ls.type || 'link'}
                      </span>
                      {ls.url && (
                        <button
                          type="button"
                          className="pc-btn s"
                          style={{ height: 28, padding: '0 10px' }}
                          onClick={(e) => {
                            e.stopPropagation()
                            window.open(ls.url, '_blank', 'noopener,noreferrer')
                          }}
                        >
                          <PcIcon name="external" size={13} />
                          Open
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      ) : !editingBody ? (
        <div
          style={{ margin: '20px 0 0', cursor: 'pointer' }}
          title="Click to edit note"
          onClick={() => setEditingBody(true)}
        >
          {bodyText ? (
            <PcFormattedProse text={bodyText} />
          ) : (
            <span style={{ color: 'var(--pc-mute)', fontSize: 15 }}>Click to add note text…</span>
          )}
          {sourceExcerpt && (
            <div
              style={{
                marginTop: 14,
                padding: '10px 14px',
                borderRadius: 10,
                borderLeft: '3px solid var(--pc-blue-ink)',
                background: 'var(--pc-surf2)',
                fontSize: 13.5,
                fontStyle: 'italic',
                color: 'var(--pc-mute)',
              }}
            >
              “{sourceExcerpt}”
            </div>
          )}
        </div>
      ) : (
        <div style={{ marginTop: 18 }}>
          <textarea
            className="pc-textarea"
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" className="pc-btn p" onClick={handleSaveBody}>Save</button>
            <button type="button" className="pc-btn s" onClick={() => setEditingBody(false)}>Cancel</button>
          </div>
        </div>
      )}

      {(!isToolOrEntityPage || checklist.length > 0) && (
      <div style={{ marginTop: 26 }}>
        <div className="pc-section-head">
          <h2 className="pc-section-title">Checklist</h2>
          <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
            {doneCount} of {checklist.length}
          </span>
        </div>
        <div className="pc-card">
          {checklist.map((c, i) => (
            <div key={i} className="pc-checklist-row">
              <button
                type="button"
                aria-label={c.done ? 'Mark incomplete' : 'Mark complete'}
                className={`pc-check-circle ${c.done ? 'done' : ''}`}
                onClick={() => handleToggleCheck(i)}
              >
                {c.done && <PcIcon name="check" size={12} />}
              </button>
              <span
                style={{
                  flex: 1,
                  fontSize: 15,
                  color: c.done ? 'var(--pc-mute2)' : 'var(--pc-ink)',
                  textDecoration: c.done ? 'line-through' : 'none',
                }}
              >
                {c.text}
              </span>
            </div>
          ))}
          <div style={{ paddingTop: checklist.length > 0 ? 12 : 0 }}>
            {!addingItem ? (
              <button type="button" className="pc-btn t" onClick={() => setAddingItem(true)}>
                <PcIcon name="plus" size={15} />
                Add item
              </button>
            ) : (
              <form onSubmit={handleAddCheck} style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  autoFocus
                  className="pc-input"
                  style={{ flex: 1 }}
                  placeholder="Checklist item…"
                  value={newCheckText}
                  onChange={(e) => setNewCheckText(e.target.value)}
                />
                <button type="submit" className="pc-btn p" style={{ height: 32 }}>Add</button>
                <button type="button" className="pc-btn s" style={{ height: 32 }} onClick={() => setAddingItem(false)}>
                  Cancel
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
      )}
    </PcDetailShell>
  )
}
