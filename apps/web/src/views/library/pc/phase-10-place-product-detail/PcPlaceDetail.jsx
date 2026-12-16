import React, { useEffect, useMemo, useState } from 'react'
import AmethystMap from '../../../../mobile/components/library/map/AmethystMap.jsx'
import {
  PcIcon,
  PcDetailShell,
  PcDetailSidebar,
  PcSegmentedControl,
  usePcDetailItem,
  parseSummaryParts,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import {
  PLACE_PROGRESS_ORDER,
  PLACE_STATUS_LABELS,
  httpUrl,
  normalizePlaceData,
} from './placeHelpers.js'
import './phase-10.css'

const STATUS_OPTIONS = PLACE_PROGRESS_ORDER.map((key) => ({
  key,
  label: PLACE_STATUS_LABELS[key],
}))

export default function PcPlaceDetail({
  item: initialItem,
  backLabel = null,
  onClose,
  onBack,
  onUpdate,
  onDelete,
  onSelectItem,
  onOpenPlacesMap,
  onSyntheticPatch,
  onSaveSynthetic,
  onToggleSyntheticChecked,
  toast,
  showToast,
}) {
  const notify = toast || showToast
  const handleBack = onClose || onBack

  const {
    item,
    lists,
    enriching,
    isProcessing,
    saving,
    patchItem,
    handleEnrich,
    handleToggleFavorite,
    handleDelete,
    handleShare,
    handleOpenOriginal,
    handleToggleCollection,
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose: handleBack, onSyntheticPatch, toast: notify })

  const data = useMemo(() => normalizePlaceData(item), [item])
  const { overview } = useMemo(() => parseSummaryParts(item), [item])
  const progress = PLACE_PROGRESS_ORDER.includes(item?.progress) ? item.progress : 'unstarted'

  const savedNotes = String(item?.notes ?? '')
  const [notesDraft, setNotesDraft] = useState(savedNotes)

  useEffect(() => {
    setNotesDraft(String(item?.notes ?? ''))
  }, [item?.id, item?.notes])

  if (!item || !data) return null

  const locations = data.coords
    ? [{ id: item.id || 'place-1', title: item.title || 'Place', coords: data.coords }]
    : []

  const handleSaveNotes = async () => {
    if (saving || notesDraft === savedNotes) return
    await patchItem({ notes: notesDraft }, 'Notes saved')
  }

  const openMapExternal = () => {
    if (data.mapLink) {
      window.open(data.mapLink, '_blank', 'noopener,noreferrer')
    } else {
      handleOpenOriginal()
    }
  }

  const planCard = data.planContext ? (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">Part of a plan</div>
      </div>
      <button
        type="button"
        className="pc10-plan-row"
        onClick={() => onSelectItem?.(data.planContext)}
      >
        <div className="pc10-plan-icon">
          <PcIcon name="file" size={18} />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="pc-clamp1" style={{ fontSize: 13, fontWeight: 600 }}>
            {data.planContext.title || 'Linked item'}
          </div>
          {data.planContext.notes && (
            <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
              {data.planContext.notes}
            </div>
          )}
        </div>
      </button>
    </div>
  ) : null

  return (
    <PcDetailShell
      kindLabel="Place"
      item={item}
      backLabel={backLabel}
      onBack={handleBack}
      onShare={handleShare}
      onOpenOriginal={data.mapLink || item?.url ? openMapExternal : undefined}
      sidebar={
        <PcDetailSidebar
          item={item}
          detailRows={data.detailsRows}
          lists={lists}
          enriching={enriching}
          onEnrich={handleEnrich}
          onToggleFavorite={handleToggleFavorite}
          onDelete={handleDelete}
          onToggleCollection={handleToggleCollection}
          onSaveSynthetic={onSaveSynthetic}
          onToggleSyntheticChecked={onToggleSyntheticChecked}
          extraCardsBefore={planCard}
        />
      }
    >
      <div className="pc10-hero-map">
        {locations.length > 0 ? (
          <AmethystMap
            locations={locations}
            initialStyle="liberty"
            showControls={true}
            showRecenter={true}
            showStyleSwitcher={true}
          />
        ) : (
          <div className="pc10-hero-map-empty">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 21s-7-6-7-11a7 7 0 0114 0c0 5-7 11-7 11z" />
              <circle cx="12" cy="10" r="2.5" />
            </svg>
            <span>No coordinates stored for this place</span>
          </div>
        )}
        {data.mapLink && (
          <a
            href={data.mapLink}
            target="_blank"
            rel="noreferrer"
            className="pc-glass-dark pc10-map-open-chip"
          >
            <PcIcon name="external" size={12} />
            Open in Maps
          </a>
        )}
      </div>

      <h1 className="pc10-title">{item.title || 'Untitled place'}</h1>
      <div className="pc10-subtitle">
        {[data.typeLabel, data.subtitle, data.planContext?.title ? `Saved from ${data.planContext.title}` : '']
          .filter(Boolean)
          .join(' · ')}
      </div>

      {(data.directionsLink || onOpenPlacesMap) && (
        <div className="pc10-actions">
          {data.directionsLink && (
            <a
              className="pc-btn p"
              href={data.directionsLink}
              target="_blank"
              rel="noreferrer"
              style={{ textDecoration: 'none' }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 21s-7-6-7-11a7 7 0 0114 0c0 5-7 11-7 11z" />
                <circle cx="12" cy="10" r="2.5" />
              </svg>
              Directions
            </a>
          )}
          {onOpenPlacesMap && (
            <button type="button" className="pc-btn s" onClick={onOpenPlacesMap}>
              <PcIcon name="external" size={15} />
              Places map
            </button>
          )}
        </div>
      )}

      <div className="pc-section">
        <div className="pc-mono pc10-label">Your status</div>
        <div style={{ marginBottom: 18 }}>
          <PcSegmentedControl
            options={STATUS_OPTIONS}
            value={progress}
            width={360}
            onChange={(next) => patchItem({ progress: next })}
          />
        </div>
      </div>

      {(enriching || isProcessing) && !overview ? (
        <div className="pc-card" style={{ marginBottom: 16 }} data-testid="pc-place-about-skeleton">
          <div className="pc-card-head">
            <div className="pc-card-title">About</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="pc-shimmer" style={{ height: 13, width: '90%' }} />
            <div className="pc-shimmer" style={{ height: 13, width: '72%' }} />
          </div>
        </div>
      ) : overview ? (
        <div className="pc-card" style={{ marginBottom: 16 }}>
          <div className="pc-card-head">
            <div className="pc-card-title">About</div>
          </div>
          <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', color: 'var(--pc-ink)' }}>
            {overview}
          </p>
        </div>
      ) : null}

      {data.infoRows.length > 0 && (
        <div className="pc-card-compact">
          <div className="pc-card-head">
            <div className="pc-card-title">Info</div>
          </div>
          {data.infoRows.map((row) => (
            <div key={row.label} className="pc-kv-row">
              <span className="pc-kv-label">{row.label}</span>
              {row.key === 'website' && httpUrl(row.value) ? (
                <a
                  className="pc-kv-val"
                  href={httpUrl(row.value)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--pc-blue-ink)', textDecoration: 'none' }}
                >
                  {row.value}
                </a>
              ) : (
                <span className="pc-kv-val">{row.value}</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="pc-section">
        <div className="pc-section-head">
          <h2 className="pc-section-title">Your notes</h2>
          {notesDraft !== savedNotes && (
            <button
              type="button"
              className="pc-btn t"
              style={{ height: 28, padding: '0 10px' }}
              disabled={saving}
              onClick={handleSaveNotes}
            >
              {saving ? 'Saving…' : 'Save note'}
            </button>
          )}
        </div>
        <textarea
          className="pc10-notes-box"
          aria-label="Your notes"
          value={notesDraft}
          disabled={saving}
          placeholder="Add what you want to try here, like stalls, food or opening times…"
          onChange={(e) => setNotesDraft(e.target.value)}
          onBlur={handleSaveNotes}
        />
      </div>
    </PcDetailShell>
  )
}
