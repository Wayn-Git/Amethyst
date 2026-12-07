import React, { useMemo } from 'react'
import LibraryGrid from '../../LibraryGrid.jsx'
import { PcIcon } from '../phase-00-shell-and-library-list/PcIcons.jsx'
import {
  getItemThumbnail,
  getKindIcon,
  getKindTint,
} from '../phase-00-shell-and-library-list/PcLibraryHelpers.js'
import './phase-02.css'

function CollectionCoverGrid({ list, itemsById }) {
  const memberIds = Array.isArray(list.member_item_ids) ? list.member_item_ids : []
  const slots = [0, 1, 2, 3].map((idx) => {
    const id = memberIds[idx]
    return id ? itemsById.get(id) || null : null
  })

  return (
    <div className="pc-lib-coll-mosaic">
      {slots.map((it, idx) => {
        const tint = it ? getKindTint(it.kind) : 'var(--t-other)'
        const thumb = it ? getItemThumbnail(it) : ''
        const icon = it ? getKindIcon(it.kind) : 'folder'
        return (
          <div
            key={idx}
            className="pc-lib-coll-tile"
            style={{ background: tint }}
          >
            {thumb ? (
              <img
                src={thumb}
                alt=""
                loading="lazy"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            ) : (
              <PcIcon name={icon} size={20} strokeWidth={1.5} />
            )}
          </div>
        )
      })}
    </div>
  )
}

export default function PcCollectionsView({
  userLists = [],
  smartLists = [],
  items = [],
  tagCounts = {},
  cardActionProps = {},
  onOpenCollection,
  onNewCollection,
  onCreateSuggested,
  onSelectItem,
}) {
  const itemsById = useMemo(() => {
    const map = new Map()
    for (const it of items) map.set(it.id, it)
    return map
  }, [items])

  const recentlyAdded = useMemo(() => {
    const weekAgo = Date.now() - 7 * 86400000
    return items
      .filter((it) => {
        const t = new Date(it.created_at || it.consumed_on || 0).getTime()
        return Number.isFinite(t) && t >= weekAgo
      })
      .slice(0, 4)
  }, [items])

  const suggestedFromTags = useMemo(() => {
    const existing = new Set(userLists.map((l) => String(l.title || '').toLowerCase()))
    return Object.entries(tagCounts || {})
      .filter(([tag]) => !existing.has(tag.toLowerCase()))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
  }, [tagCounts, userLists])

  if (userLists.length === 0) {
    return (
      <div>
        <div style={{ maxWidth: 520, margin: '30px auto 0', textAlign: 'center' }}>
          <div className="pc-lib-empty-icon">
            <PcIcon name="layers" size={32} strokeWidth={1.6} />
          </div>
          <h2 className="pc-lib-empty-title">Group your saves</h2>
          <p className="pc-lib-empty-desc">
            Collections keep related saves together, like a trip, a project or a watch list.
          </p>
          <div style={{ marginTop: 22, display: 'flex', justifyContent: 'center', gap: 10 }}>
            <button
              type="button"
              className="pc-lib-btn pc-lib-btn--primary"
              style={{ height: 38 }}
              onClick={onNewCollection}
            >
              <PcIcon name="plus" size={15} />
              <span>New collection</span>
            </button>
          </div>

          {suggestedFromTags.length > 0 ? (
            <div style={{ marginTop: 36, width: '100%' }}>
              <div
                className="pc-lib-mono"
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--mute2)',
                  marginBottom: 12,
                  textAlign: 'left',
                }}
              >
                Suggested from your tags
              </div>
              <div style={{ display: 'grid', gap: 10 }}>
                {suggestedFromTags.map(([tag, count]) => {
                  const title = tag.charAt(0).toUpperCase() + tag.slice(1)
                  return (
                    <div
                      key={tag}
                      style={{
                        background: 'var(--surf)',
                        border: '1px solid var(--line)',
                        borderRadius: 10,
                        padding: 14,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 14,
                      }}
                    >
                      <span
                        style={{
                          display: 'flex',
                          width: 38,
                          height: 38,
                          borderRadius: 9,
                          background: 'var(--soft)',
                          color: 'var(--blue-ink)',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <PcIcon name="hash" size={17} />
                      </span>
                      <div style={{ flex: 1, textAlign: 'left' }}>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>{title}</div>
                        <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>
                          From #{tag} ({count} {count === 1 ? 'save' : 'saves'})
                        </div>
                      </div>
                      <button
                        type="button"
                        className="pc-lib-btn pc-lib-btn--soft"
                        style={{ height: 30 }}
                        onClick={() => onCreateSuggested?.(title)}
                      >
                        Create
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>

        {smartLists.length > 0 ? (
          <section aria-label="Smart groups" style={{ marginTop: 40 }}>
            <div className="pc-lib-section-head">
              <span className="pc-lib-mono pc-lib-section-title">SMART GROUPS</span>
              <span className="pc-lib-mono pc-lib-section-count">
                {smartLists.length} {smartLists.length === 1 ? 'item' : 'items'}
              </span>
            </div>
            <div className="pc-lib-grid-4">
              {smartLists.map((list) => {
                const count = list.item_count ?? list.count ?? list.member_item_ids?.length ?? 0
                return (
                  <button
                    key={list.id}
                    type="button"
                    className="pc-lib-smart-card pc-lib-focus"
                    onClick={() => onOpenCollection?.(list)}
                  >
                    <span className="pc-lib-smart-icon">
                      <PcIcon name="sparkles" size={16} />
                    </span>
                    <div style={{ marginTop: 12, fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>
                      {list.title}
                    </div>
                    <div style={{ marginTop: 3, fontSize: 12, color: 'var(--mute)' }}>
                      {list.description || `${count} ${count === 1 ? 'save' : 'saves'}`}
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        ) : null}
      </div>
    )
  }

  return (
    <div>
      <div className="pc-lib-grid-4" style={{ alignItems: 'stretch' }}>
        {userLists.map((list) => {
          const count = list.item_count ?? list.count ?? list.member_item_ids?.length ?? 0
          return (
            <button
              key={list.id}
              type="button"
              className="pc-lib-coll-card pc-lib-focus"
              onClick={() => onOpenCollection?.(list)}
            >
              <CollectionCoverGrid list={list} itemsById={itemsById} />
              <div
                style={{
                  padding: '12px 2px 2px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <span style={{ color: 'var(--mute)', display: 'inline-flex' }}>
                  <PcIcon name="folder" size={14} />
                </span>
                <span
                  className="pc-lib-clamp1"
                  style={{ fontSize: 14.5, fontWeight: 700, flex: 1, color: 'var(--ink)' }}
                >
                  {list.title}
                </span>
                <span className="pc-lib-mono" style={{ fontSize: 11, color: 'var(--mute)' }}>
                  {count} {count === 1 ? 'save' : 'saves'}
                </span>
              </div>
            </button>
          )
        })}

        <button
          type="button"
          className="pc-lib-coll-new pc-lib-focus"
          onClick={onNewCollection}
        >
          <PcIcon name="plus" size={20} />
          <span>New collection</span>
        </button>
      </div>

      {smartLists.length > 0 ? (
        <section aria-label="Smart groups">
          <div className="pc-lib-section-head">
            <span className="pc-lib-mono pc-lib-section-title">SMART GROUPS</span>
            <span className="pc-lib-mono pc-lib-section-count">
              {smartLists.length} {smartLists.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          <div className="pc-lib-grid-4">
            {smartLists.map((list) => {
              const count = list.item_count ?? list.count ?? list.member_item_ids?.length ?? 0
              return (
                <button
                  key={list.id}
                  type="button"
                  className="pc-lib-smart-card pc-lib-focus"
                  onClick={() => onOpenCollection?.(list)}
                >
                  <span className="pc-lib-smart-icon">
                    <PcIcon name="sparkles" size={16} />
                  </span>
                  <div style={{ marginTop: 12, fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>
                    {list.title}
                  </div>
                  <div style={{ marginTop: 3, fontSize: 12, color: 'var(--mute)' }}>
                    {list.description || `${count} ${count === 1 ? 'save' : 'saves'}`}
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      ) : null}

      {recentlyAdded.length > 0 ? (
        <section aria-label="Recently added">
          <div className="pc-lib-section-head">
            <span className="pc-lib-mono pc-lib-section-title">RECENTLY ADDED</span>
            <span className="pc-lib-mono pc-lib-section-count">
              {recentlyAdded.length} {recentlyAdded.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          <LibraryGrid
            items={recentlyAdded}
            total={recentlyAdded.length}
            showing={recentlyAdded.length}
            totalShowing={recentlyAdded.length}
            {...cardActionProps}
            onSelect={onSelectItem}
          />
        </section>
      ) : null}
    </div>
  )
}

