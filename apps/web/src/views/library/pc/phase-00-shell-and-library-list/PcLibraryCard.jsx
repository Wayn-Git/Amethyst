import React, { useState } from 'react'
import { PcIcon } from './PcIcons.jsx'
import { RealLinkIcon, getLinkPlatform } from '../../../../mobile/linkIcons.jsx'
import {
  formatDuration,
  formatShortDate,
  getItemResourceLinks,
  getItemSourceLabel,
  getItemThumbnail,
  getKindIcon,
  getKindLabel,
  getKindTint,
  getProgressLabel,
  normalizeTags,
} from './PcLibraryHelpers.js'

function CardThumbnail({ item, heightClass = '', iconSize = 40 }) {
  const [imgFailed, setImgFailed] = useState(false)
  const [fitMode, setFitMode] = useState('cover') // 'cover' | 'tiny' | 'contain'
  const thumb = getItemThumbnail(item)
  const duration = formatDuration(item.duration_seconds || item.duration)
  const tint = getKindTint(item.kind)
  const plat = getLinkPlatform(item.url || '', item.kind || 'article', item.title || '')

  return (
    <div
      className={`pc-lib-thumb ${heightClass}`}
      style={{ background: fitMode === 'contain' ? '#0d0f14' : (thumb && !imgFailed ? tint : (plat.iconBg || tint)) }}
    >
      {thumb && !imgFailed ? (
        <img
          src={thumb}
          alt=""
          loading="lazy"
          style={
            fitMode === 'tiny'
              ? { width: 52, height: 52, objectFit: 'contain', borderRadius: 12, boxShadow: '0 4px 14px rgba(0,0,0,0.12)' }
              : fitMode === 'contain'
                ? { objectFit: 'contain' }
                : undefined
          }
          onLoad={(e) => {
            const w = e.currentTarget?.naturalWidth
            const h = e.currentTarget?.naturalHeight
            if (w > 0 && h > 0 && (w <= 8 || h <= 8)) {
              setImgFailed(true)
            } else if (w > 0 && h > 0 && w <= 128 && h <= 128) {
              setFitMode('tiny')
            } else if (w > 0 && h > 0 && (h > w * 1.15 || w / h >= 1.85)) {
              setFitMode('contain')
            }
          }}
          onError={() => setImgFailed(true)}
        />
      ) : (
        <div
          style={{
            width: Math.max(46, Math.round(iconSize * 1.45)),
            height: Math.max(46, Math.round(iconSize * 1.45)),
            borderRadius: 15,
            background: plat.iconBg || 'var(--surf)',
            boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
            display: 'grid',
            placeItems: 'center',
          }}
        >
          <RealLinkIcon
            url={item.url || ''}
            explicitType={item.kind || 'article'}
            name={item.title || item.site || ''}
            size={Math.max(24, Math.round(iconSize * 0.72))}
          />
        </div>
      )}
      {duration ? (
        <span className="pc-lib-glass-dark pc-lib-mono pc-lib-duration">
          {duration}
        </span>
      ) : null}
    </div>
  )
}

export function PcJumpBackInCard({ item, onSelect }) {
  const kindLabel = getKindLabel(item.kind)
  const progressLabel = getProgressLabel(item)
  const subMeta = item.resume_label || item.progress_note || progressLabel

  return (
    <div
      className="pc-lib-card pc-lib-focus"
      role="button"
      tabIndex={0}
      onClick={() => onSelect?.(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect?.(item)
        }
      }}
    >
      <CardThumbnail item={item} heightClass="pc-lib-thumb--jbi" iconSize={34} />
      <div style={{ padding: '12px 2px 2px' }}>
        <div
          className="pc-lib-mono"
          style={{
            fontSize: 10.5,
            letterSpacing: '0.06em',
            color: 'var(--mute2)',
            textTransform: 'uppercase',
          }}
        >
          {kindLabel} · {progressLabel}
        </div>
        <div
          className="pc-lib-clamp1"
          style={{ marginTop: 5, fontSize: 14.5, fontWeight: 700, color: 'var(--ink)' }}
        >
          {item.title || item.url || 'Untitled'}
        </div>
        <div
          className="pc-lib-mono pc-lib-clamp1"
          style={{ marginTop: 3, fontSize: 11, color: 'var(--mute)' }}
        >
          {subMeta}
        </div>
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="pc-lib-btn pc-lib-btn--soft"
            style={{ width: '100%', height: 32 }}
            onClick={(e) => {
              e.stopPropagation()
              onSelect?.(item)
            }}
          >
            <PcIcon name="play" size={14} />
            <span>Resume</span>
          </button>
        </div>
      </div>
    </div>
  )
}

export function PcGridItemCard({ item, onSelect }) {
  const kindLabel = getKindLabel(item.kind)
  const source = getItemSourceLabel(item)
  const meta = source && source !== kindLabel ? `${kindLabel} · ${source}` : kindLabel

  return (
    <div
      className="pc-lib-card pc-lib-card--compact pc-lib-focus"
      role="button"
      tabIndex={0}
      onClick={() => onSelect?.(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect?.(item)
        }
      }}
    >
      <CardThumbnail item={item} heightClass="pc-lib-thumb--compact" iconSize={32} />
      <div
        className="pc-lib-clamp1"
        style={{ marginTop: 10, fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}
      >
        {item.title || item.url || 'Untitled'}
      </div>
      {(item.is_enriching || item.status === 'enriching' || item.status === 'processing' || item.status === 'received') ? (
        <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }} data-testid="pc-grid-enrich-skeleton">
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--blue-ink)' }}>Enriching…</div>
          <div className="pc-lib-shimmer" style={{ height: 10, width: '78%' }} />
        </div>
      ) : (
        <div
          className="pc-lib-clamp1"
          style={{ marginTop: 2, fontSize: 12, color: 'var(--mute)' }}
        >
          {meta}
        </div>
      )}
    </div>
  )
}

export function PcTimelineItemCard({
  item,
  onSelect,
  onTagClick,
  onAddToCollection,
}) {
  const kind = String(item.kind || '').toLowerCase()
  const isNote = kind === 'note' || kind === 'checklist'
  const sourceLabel = getItemSourceLabel(item)
  const resourceLinks = getItemResourceLinks(item)
  const progressLabel = getProgressLabel(item)
  const summary = item.summary || item.description || item.capture_note || item.excerpt || ''
  const tags = normalizeTags(item.tags).slice(0, 3)
  const dateStr = formatShortDate(item.consumed_on || item.created_at)
  const readTime = item.read_time_minutes || item.reading_time
  const kindIcon = getKindIcon(item.kind)

  return (
    <div
      className="pc-lib-card pc-lib-focus"
      role="button"
      tabIndex={0}
      onClick={() => onSelect?.(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect?.(item)
        }
      }}
    >
      {onAddToCollection ? (
        <div className="pc-lib-card-actions">
          <button
            type="button"
            className="pc-lib-card-act-btn"
            aria-label="Add to collection"
            title="Add to collection"
            onClick={(e) => {
              e.stopPropagation()
              onAddToCollection(item)
            }}
          >
            <PcIcon name="folder" size={13} />
          </button>
        </div>
      ) : null}

      {(!isNote || Boolean(item.thumbnail_path || item.has_thumbnail || item.thumbnail_url || item.entity?.poster || item.entity?.cover)) ? <CardThumbnail item={item} iconSize={40} /> : null}

      <div style={{ padding: isNote ? '4px 2px 2px' : '14px 2px 2px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 12.5,
            color: 'var(--mute)',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <span style={{ display: 'inline-flex', flex: 'none' }}>
              <RealLinkIcon
                url={item.url || ''}
                explicitType={item.kind || 'article'}
                name={item.title || sourceLabel}
                size={14}
              />
            </span>
            <span className="pc-lib-clamp1">{sourceLabel}</span>
          </span>
          {isNote ? (
            <span
              className="pc-lib-mono"
              style={{
                fontSize: 10,
                padding: '2px 6px',
                borderRadius: 4,
                background: 'var(--surf3)',
                color: 'var(--mute2)',
                flex: 'none',
              }}
            >
              {kind.toUpperCase()}
            </span>
          ) : null}
        </div>

        <div className="pc-lib-card-title pc-lib-clamp2">
          {item.title || item.url || 'Untitled'}
        </div>

        {progressLabel ? (
          <div style={{ marginTop: 9 }}>
            <span className="pc-lib-status-chip">
              <span style={{ color: 'var(--mute2)', display: 'inline-flex' }}>
                <PcIcon name="bookmark" size={10} />
              </span>
              {progressLabel}
            </span>
          </div>
        ) : null}

        {(item.is_enriching || item.status === 'enriching' || item.status === 'processing' || item.status === 'received') ? (
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="pc-timeline-enrich-skeleton">
            <span className="pc-lib-status-chip" style={{ width: 'fit-content', color: 'var(--blue-ink)' }}>
              Enriching…
            </span>
            <div className="pc-lib-shimmer" style={{ height: 11, width: '92%' }} />
            <div className="pc-lib-shimmer" style={{ height: 11, width: '72%' }} />
          </div>
        ) : summary ? (
          <div className="pc-lib-card-desc pc-lib-clamp3">{summary}</div>
        ) : null}

        {tags.length > 0 ? (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {tags.map((tag) => (
              <button
                key={tag}
                type="button"
                className="pc-lib-mono pc-lib-tag-pill"
                onClick={(e) => {
                  e.stopPropagation()
                  onTagClick?.(tag)
                }}
              >
                <span style={{ color: 'var(--blue-ink)', marginRight: 1 }}>#</span>
                {tag}
              </button>
            ))}
          </div>
        ) : null}

        {resourceLinks.length > 0 ? (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {resourceLinks.map((lnk, idx) => (
              <a
                key={`${lnk.url}-${idx}`}
                href={lnk.url}
                target="_blank"
                rel="noreferrer"
                className="pc-lib-link-chip"
                onClick={(e) => e.stopPropagation()}
              >
                <span style={{ display: 'inline-flex', flex: 'none' }}>
                  <RealLinkIcon
                    url={lnk.url || ''}
                    explicitType={lnk.type || 'link'}
                    name={lnk.label || ''}
                    size={13}
                  />
                </span>
                <span>{lnk.label}</span>
                <span style={{ opacity: 0.65, display: 'inline-flex' }}>
                  <PcIcon name="external" size={10} strokeWidth={2.2} />
                </span>
              </a>
            ))}
          </div>
        ) : null}

        {dateStr ? (
          <div className="pc-lib-card-foot pc-lib-mono">
            <span style={{ display: 'inline-flex' }}>
              <PcIcon name="calendar" size={11} />
            </span>
            <span>{dateStr}</span>
            {readTime ? <span>· {readTime} min read</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

