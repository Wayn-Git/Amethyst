import React, { useMemo, useState } from 'react'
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
  normalizeArray,
  parseSummaryParts,
  usePcDetailItem,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import {
  PLACE_PROGRESS_ORDER,
  PRODUCT_STATUS_LABELS,
  hostOf,
  normalizeProductData,
} from './placeHelpers.js'
import './phase-10.css'

const STATUS_OPTIONS = PLACE_PROGRESS_ORDER.map((key) => ({
  key,
  label: PRODUCT_STATUS_LABELS[key],
}))

export default function PcProductDetail({
  item: initialItem,
  backLabel = null,
  onClose,
  onBack,
  onUpdate,
  onDelete,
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
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose: handleBack, onSyntheticPatch, toast: notify })

  const [activeTab, setActiveTab] = useState('overview')
  const [thumbFailed, setThumbFailed] = useState(false)

  const data = useMemo(() => normalizeProductData(item), [item])
  const { overview } = useMemo(() => parseSummaryParts(item), [item])
  const cleanOverview = overview && !/we can't find the page you are looking for|page not found|404/i.test(overview)
    ? overview
    : ''
  const progress = PLACE_PROGRESS_ORDER.includes(item?.progress) ? item.progress : 'unstarted'
  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const linksCount = (item?.url ? 1 : 0) + Math.max(resources.length, harvestedLinks.length)
  const notesCount = item?.notes && String(item.notes).trim() ? 1 : 0

  if (!item || !data) return null

  const thumbUrl = !thumbFailed
    ? item.thumbnail_url || item.thumbnailUrl || (!item.synthetic && item.id && api.thumbnailUrl ? api.thumbnailUrl(item.id, { full: true }) : null)
    : null

  return (
    <PcDetailShell
      kindLabel="Product"
      item={item}
      backLabel={backLabel}
      onBack={handleBack}
      onShare={handleShare}
      onOpenOriginal={handleOpenOriginal}
      sidebar={
        <PcDetailSidebar
          item={item}
          detailRows={data.kvRows}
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
      <div className="pc10-hero-product">
        {thumbUrl ? (
          <PcItemMedia item={item} fallbackIcon="file" />
        ) : (
          <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 8h14l-1 12H6z" />
            <path d="M9 8V6a3 3 0 016 0v2" />
          </svg>
        )}
      </div>

      <h1 className="pc10-title">{item.title || 'Untitled product'}</h1>
      {(data.price || data.meta) && (
        <div className="pc10-subtitle">
          {data.price && <span className="pc10-price">{data.price}</span>}
          {data.meta && <span>{data.meta}</span>}
        </div>
      )}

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
        <>
          <div>
            <div className="pc-mono pc10-label">Your status</div>
            <div style={{ marginBottom: 18 }}>
              <PcSegmentedControl
                options={STATUS_OPTIONS}
                value={progress}
                width={330}
                onChange={(next) => patchItem({ progress: next })}
              />
            </div>
          </div>

          {(data.targetPrice || data.priceAlertOn || item.remind_at) && (
            <div className="pc-card-compact" style={{ padding: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <span
                  style={{
                    display: 'flex',
                    width: 38,
                    height: 38,
                    borderRadius: 9,
                    background: 'var(--pc-soft)',
                    color: 'var(--pc-blue-ink)',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <PcIcon name="bell" size={17} />
                </span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>Price alert</div>
                  <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                    {data.targetPrice
                      ? `Target · ${data.targetPrice}`
                      : data.priceAlertOn
                        ? 'Tracking price drops'
                        : 'Active reminder'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {(enriching || isProcessing) && !cleanOverview ? (
            <div className="pc-card" style={{ marginTop: 14, marginBottom: 14 }} data-testid="pc-product-about-skeleton">
              <div className="pc-card-head">
                <div className="pc-card-title">About</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="pc-shimmer" style={{ height: 13, width: '90%' }} />
                <div className="pc-shimmer" style={{ height: 13, width: '74%' }} />
              </div>
            </div>
          ) : cleanOverview ? (
            <div className="pc-card" style={{ marginTop: 14, marginBottom: 14 }}>
              <div className="pc-card-head">
                <div className="pc-card-title">About</div>
              </div>
              <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', color: 'var(--pc-ink)' }}>
                {cleanOverview}
              </p>
            </div>
          ) : null}

          {data.shopRows.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Where to buy</h2>
                <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
                  {data.shopRows.length} {data.shopRows.length === 1 ? 'store' : 'stores'}
                </span>
              </div>
              <div className="pc10-store-card">
                {data.shopRows.map((shop) => (
                  <div key={shop.url} className="pc10-store-row">
                    <span className="pc10-store-tile">
                      {shop.label.charAt(0).toUpperCase()}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 600 }}>
                        {shop.label}
                      </div>
                      {data.price && (
                        <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{data.price}</div>
                      )}
                    </div>
                    <a
                      className="pc-btn t"
                      style={{ height: 30, textDecoration: 'none' }}
                      href={shop.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <PcIcon name="external" size={15} />
                      Open
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.hasUrl && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Saved from</h2>
              </div>
              <div className="pc-card-compact" style={{ padding: 14 }}>
                <div className="pc10-saved-from">
                  <div className="pc10-saved-thumb">
                    {thumbUrl ? (
                      <img src={thumbUrl} alt="" onError={() => setThumbFailed(true)} />
                    ) : (
                      <PcIcon name="link" size={18} />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 600 }}>
                      {item.title || hostOf(item.url)}
                    </div>
                    <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                      {getDomain(item.url) || hostOf(item.url)}
                    </div>
                  </div>
                  <a
                    className="pc-btn s"
                    style={{ textDecoration: 'none' }}
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <PcIcon name="external" size={15} />
                    Open
                  </a>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {activeTab === 'links' && (
        <PcLinksTab
          item={item}
          harvestedLinks={harvestedLinks}
          onPatchItem={patchItem}
          toast={notify}
        />
      )}

      {activeTab === 'notes' && <PcNotesTab item={item} onPatchItem={patchItem} />}
    </PcDetailShell>
  )
}
