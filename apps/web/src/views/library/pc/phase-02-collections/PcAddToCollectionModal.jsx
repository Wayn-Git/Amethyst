import React, { useEffect, useState } from 'react'
import { api } from '../../../../api.js'
import { PcIcon } from '../phase-00-shell-and-library-list/PcIcons.jsx'
import {
  getItemSourceLabel,
  getItemThumbnail,
  getKindIcon,
  getKindLabel,
  getKindTint,
} from '../phase-00-shell-and-library-list/PcLibraryHelpers.js'
import './phase-02.css'

export default function PcAddToCollectionModal({
  open,
  item,
  onClose,
  onUpdated,
  toast,
}) {
  const [lists, setLists] = useState([])
  const [memberIds, setMemberIds] = useState(() => new Set())
  const [loading, setLoading] = useState(true)
  const [creatingOpen, setCreatingOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    api
      .getLibraryLists()
      .then((res) => {
        if (cancelled) return
        const loaded = (Array.isArray(res) ? res : res?.lists || []).filter((l) => !l.is_smart)
        setLists(loaded)
        const ids = new Set()
        for (const row of loaded) {
          if (Array.isArray(row.member_item_ids) && row.member_item_ids.includes(item?.id)) {
            ids.add(row.id)
          }
        }
        setMemberIds(ids)
      })
      .catch((err) => {
        if (!cancelled) toast?.(`Could not load collections: ${err.message}`, 'error')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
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
  }, [open, item?.id, onClose, toast])

  if (!open || !item) return null

  const toggle = async (listId) => {
    if (!item?.id) return
    const wasMember = memberIds.has(listId)
    setMemberIds((prev) => {
      const next = new Set(prev)
      if (wasMember) next.delete(listId)
      else next.add(listId)
      return next
    })
    try {
      if (wasMember) {
        await api.removeLibraryListMember(listId, { item_id: item.id })
      } else {
        await api.addLibraryListMember(listId, { item_id: item.id })
      }
      onUpdated?.()
    } catch (err) {
      setMemberIds((prev) => {
        const next = new Set(prev)
        if (wasMember) next.add(listId)
        else next.delete(listId)
        return next
      })
      toast?.(`Could not update collection: ${err.message}`, 'error')
    }
  }

  const handleCreateAndAdd = async (e) => {
    e.preventDefault()
    const title = newTitle.trim()
    if (!title || creating) return
    setCreating(true)
    try {
      const created = await api.createLibraryList({
        title,
        description: '',
        icon: 'folder',
        is_smart: false,
      })
      if (item?.id && created?.id) {
        await api.addLibraryListMember(created.id, { item_id: item.id })
        setMemberIds((prev) => new Set(prev).add(created.id))
      }
      const next = await api.getLibraryLists()
      setLists((Array.isArray(next) ? next : next?.lists || []).filter((l) => !l.is_smart))
      setNewTitle('')
      setCreatingOpen(false)
      onUpdated?.()
      toast?.(`Added to "${title}"`, 'success')
    } catch (err) {
      toast?.(`Could not create collection: ${err.message}`, 'error')
    } finally {
      setCreating(false)
    }
  }

  const thumb = getItemThumbnail(item)
  const kindIcon = getKindIcon(item.kind)
  const tint = getKindTint(item.kind)
  const kindLabel = getKindLabel(item.kind)
  const sourceLabel = getItemSourceLabel(item)

  return (
    <div
      className="pc-lib-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Add to collection"
      onClick={onClose}
    >
      <div
        className="pc-lib-glass pc-lib-modal-480"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 18,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em' }}>
            Add to collection
          </h2>
          <button
            type="button"
            aria-label="Close"
            className="pc-lib-btn pc-lib-btn--icon"
            style={{ width: 32, height: 32 }}
            onClick={onClose}
          >
            <PcIcon name="close" size={16} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 12,
            alignItems: 'center',
            padding: 10,
            borderRadius: 10,
            background: 'var(--surf2)',
            border: '1px solid var(--line)',
          }}
        >
          <div
            style={{
              position: 'relative',
              flex: 'none',
              width: 76,
              height: 44,
              borderRadius: 5,
              background: tint,
              color: 'var(--mute2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            }}
          >
            {thumb ? (
              <img
                src={thumb}
                alt=""
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            ) : (
              <PcIcon name={kindIcon} size={16} strokeWidth={1.5} />
            )}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="pc-lib-clamp1" style={{ fontSize: 13.5, fontWeight: 700 }}>
              {item.title || item.url || 'Untitled'}
            </div>
            <div className="pc-lib-clamp1" style={{ fontSize: 12, color: 'var(--mute)' }}>
              {kindLabel}{sourceLabel ? ` · ${sourceLabel}` : ''}
            </div>
          </div>
        </div>

        <div style={{ margin: '18px 0 10px' }}>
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
            Collections
          </div>
        </div>

        <div style={{ display: 'grid', gap: 8 }}>
          {loading ? (
            <div style={{ fontSize: 13, color: 'var(--mute)', padding: '12px 0' }}>
              Loading collections…
            </div>
          ) : (
            lists.map((list) => {
              const isMember = memberIds.has(list.id)
              const count = list.item_count ?? list.count ?? list.member_item_ids?.length ?? 0
              return (
                <button
                  key={list.id}
                  type="button"
                  className={`pc-lib-coll-row ${isMember ? 'is-member' : ''}`}
                  onClick={() => toggle(list.id)}
                >
                  <span
                    style={{
                      display: 'flex',
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      background: 'var(--soft)',
                      color: 'var(--blue-ink)',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flex: 'none',
                    }}
                  >
                    <PcIcon name="folder" size={16} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="pc-lib-clamp1" style={{ fontSize: 14, fontWeight: 700 }}>
                      {list.title}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--mute)' }}>
                      {count} {count === 1 ? 'save' : 'saves'}
                    </div>
                  </div>
                  {isMember ? (
                    <span className="pc-lib-coll-check">
                      <PcIcon name="check" size={13} strokeWidth={3} />
                    </span>
                  ) : null}
                </button>
              )
            })
          )}

          {creatingOpen ? (
            <form
              onSubmit={handleCreateAndAdd}
              style={{
                display: 'flex',
                gap: 8,
                padding: 10,
                borderRadius: 10,
                background: 'var(--surf2)',
                border: '1px solid var(--blue)',
              }}
            >
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Collection name…"
                autoFocus
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: 0,
                  background: 'transparent',
                  color: 'var(--ink)',
                  fontSize: 13.5,
                  fontWeight: 600,
                  outline: 'none',
                }}
              />
              <button
                type="submit"
                className="pc-lib-btn pc-lib-btn--primary"
                style={{ height: 30 }}
                disabled={creating || !newTitle.trim()}
              >
                Create
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingOpen(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                height: 52,
                padding: '0 14px',
                borderRadius: 10,
                border: '1px dashed var(--line)',
                background: 'transparent',
                color: 'var(--mute)',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              <PcIcon name="plus" size={16} />
              <span>New collection</span>
            </button>
          )}
        </div>

        <div style={{ marginTop: 18 }}>
          <button
            type="button"
            className="pc-lib-btn pc-lib-btn--primary"
            style={{ width: '100%', height: 40, fontSize: 14 }}
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

