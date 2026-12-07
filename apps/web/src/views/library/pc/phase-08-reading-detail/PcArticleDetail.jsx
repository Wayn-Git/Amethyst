import React, { useState, useMemo } from 'react'
import { getDomain } from '../../LibraryCard.jsx'
import PcEntityChecklist from '../phase-07-video-detail/PcEntityChecklist.jsx'
import {
  PcIcon,
  PcDetailShell,
  PcDetailSidebar,
  PcTabs,
  PcLinksTab,
  PcNotesTab,
  PcItemMedia,
  PcFormattedProse,
  usePcDetailItem,
  normalizeArray,
  normalizeExtraData,
  parseSummaryParts,
  formatSavedDate,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import './pc-reading-detail.css'

export default function PcArticleDetail({
  item: initialItem,
  backLabel = null,
  onClose,
  onUpdate,
  onDelete,
  onOpenEntityItem,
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
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose, toast })

  const [activeTab, setActiveTab] = useState('overview')

  const extra = useMemo(() => normalizeExtraData(item), [item])
  const overviewBlock = item?.overview_block || extra?.overview_block || null
  const hasEntityChecklist = overviewBlock?.type === 'entity_checklist' && Array.isArray(overviewBlock?.items) && overviewBlock.items.length >= 2
  const { overview, takeaways } = useMemo(() => parseSummaryParts(item), [item])
  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const domain = useMemo(() => getDomain(item?.url) || item?.app || '', [item?.url, item?.app])
  const savedLabel = useMemo(() => formatSavedDate(item), [item])
  const authorName = item?.author ? String(item.author).trim() : ''
  const readTime = item?.word_count ? `${Math.max(1, Math.round(item.word_count / 200))} min read` : ''

  const linksCount = (item?.url ? 1 : 0) + Math.max(resources.length, harvestedLinks.length)
  const notesCount = item?.notes && String(item.notes).trim() ? 1 : 0

  const detailRows = useMemo(() => [
    { label: 'Type', value: 'Article' },
    { label: 'Site', value: domain },
    { label: 'Author', value: authorName },
    { label: 'Read time', value: readTime },
    { label: 'Saved', value: savedLabel },
  ], [domain, authorName, readTime, savedLabel])

  return (
    <PcDetailShell
      kindLabel="Article"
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
        />
      }
    >
      <div className="pc-article-hero">
        <PcItemMedia item={item} fallbackIcon="file" autoContainPortrait />
      </div>

      <h1 style={{ margin: '20px 0 0', fontSize: 26, lineHeight: '32px', fontWeight: 800, letterSpacing: '-0.03em' }}>
        {item?.title || 'Untitled article'}
      </h1>

      <div style={{ marginTop: 8, fontSize: 13, color: 'var(--pc-mute)' }}>
        {[authorName || 'Article', domain, readTime, savedLabel ? `Saved ${savedLabel}` : null].filter(Boolean).join(' · ')}
      </div>

      {item?.url && (
        <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="pc-btn t" onClick={handleOpenOriginal}>
            <PcIcon name="external" size={15} />
            Read original
          </button>
          <button type="button" className="pc-btn s" disabled={enriching} onClick={handleEnrich}>
            {enriching ? 'Refreshing…' : 'Re-enrich'}
          </button>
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
        <div>
          <div className="pc-card">
            <div className="pc-card-head">
              <div className="pc-card-title">Quick summary</div>
            </div>
            {overview ? (
              <PcFormattedProse text={overview} />
            ) : (
              <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', color: 'var(--pc-mute)' }}>
                {isProcessing
                  ? 'Enriching this article in the background…'
                  : (item?.capture_note || 'No summary generated yet. Try Re-enrich to extract key takeaways.')}
              </p>
            )}
          </div>

          {hasEntityChecklist && (
            <PcEntityChecklist
              item={item}
              overviewBlock={overviewBlock}
              onPatchItem={patchItem}
              onOpenEntityItem={onOpenEntityItem}
              toast={toast}
            />
          )}

          {!hasEntityChecklist && takeaways.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Key takeaways</h2>
              </div>
              <div className="pc-card" style={{ padding: '12px 20px' }}>
                {takeaways.map((point, idx) => (
                  <div key={idx} className="pc-bullet-row">
                    <span className="pc-bullet-dot" />
                    <span>{point}</span>
                  </div>
                ))}
              </div>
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
