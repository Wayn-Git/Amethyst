import React, { useState, useMemo, useEffect } from 'react'
import { api } from '../../../../api.js'
import { getDomain } from '../../LibraryCard.jsx'
import PcEntityChecklist from '../phase-07-video-detail/PcEntityChecklist.jsx'
import {
  PcIcon,
  PcDetailShell,
  PcDetailSidebar,
  PcTabs,
  PcTabPanel,
  PcLinksTab,
  PcNotesTab,
  PcItemMedia,
  PcMediaCarousel,
  PcCopyButton,
  PcFormattedProse,
  PcStructuredStepsList,
  usePcDetailItem,
  normalizeArray,
  normalizeExtraData,
  parseSummaryParts,
  formatSavedDate,
  extractMediaSlides,
  buildMentionedEntities,
  buildCuratedLinks,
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
  const [mediaStatus, setMediaStatus] = useState({ hasRealCover: true, isTinyIcon: false })
  const [savedEntityMap, setSavedEntityMap] = useState({})

  useEffect(() => {
    setMediaStatus({ hasRealCover: true, isTinyIcon: false })
  }, [item?.id])

  const extra = useMemo(() => normalizeExtraData(item), [item])
  const overviewBlock = item?.overview_block || extra?.overview_block || null
  const hasEntityChecklist = overviewBlock?.type === 'entity_checklist' && Array.isArray(overviewBlock?.items) && overviewBlock.items.length >= 2
  const { overview, takeaways } = useMemo(() => parseSummaryParts(item), [item])
  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const mediaSlides = useMemo(() => extractMediaSlides(item), [item])
  const mentionedEntities = useMemo(() => buildMentionedEntities(item), [item])
  const domain = useMemo(() => getDomain(item?.url) || item?.app || '', [item?.url, item?.app])
  const savedLabel = useMemo(() => formatSavedDate(item), [item])
  const authorName = item?.author ? String(item.author).trim() : ''
  const readTime = item?.word_count ? `${Math.max(1, Math.round(item.word_count / 200))} min read` : ''

  const linksCount = (item?.url ? 1 : 0) + buildCuratedLinks(item, harvestedLinks).length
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
      {mediaSlides.length > 1 ? (
        <PcMediaCarousel
          slides={mediaSlides}
          title={item?.title}
          fallbackThumb={item?.id && api.thumbnailUrl ? api.thumbnailUrl(item.id, { full: true }) : null}
        />
      ) : mediaStatus.hasRealCover ? (
        <div
          className="pc-article-hero"
          style={
            mediaStatus.ratio
              ? {
                  width: '100%',
                  maxWidth:
                    mediaStatus.ratio < 0.72
                      ? '420px'
                      : mediaStatus.ratio < 0.94
                        ? '540px'
                        : mediaStatus.ratio < 1.18
                          ? '620px'
                          : '100%',
                  aspectRatio: String(Math.max(0.5, Math.min(2.1, mediaStatus.ratio))),
                  height: 'auto',
                  maxHeight: '72vh',
                  margin: mediaStatus.ratio < 1.18 ? '0 auto' : undefined,
                }
              : undefined
          }
        >
          <PcItemMedia
            item={item}
            fallbackIcon="file"
            autoContainNonWide
            enableCarousel={false}
            onMediaStatus={(st) => setMediaStatus(st)}
          />
        </div>
      ) : null}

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

      <PcTabPanel tabKey={activeTab}>
        {activeTab === 'overview' && (
          <div>
            <div className="pc-card">
              <div className="pc-card-head">
                <div className="pc-card-title">Quick summary</div>
                <PcCopyButton text={overview} label="Copy" toast={toast} />
              </div>
              {overview ? (
                <PcFormattedProse text={overview} />
              ) : (enriching || isProcessing) ? (
                <div data-testid="pc-article-overview-skeleton" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="pc-shimmer" style={{ height: 13, width: '94%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '84%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '68%' }} />
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', color: 'var(--pc-mute)' }}>
                  {item?.capture_note || 'No summary generated yet. Try Re-enrich to extract key takeaways.'}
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <h2 className="pc-section-title">
                      {overviewBlock?.type === 'steps' || takeaways.length > 5 ? 'Full breakdown' : 'Key takeaways'}
                    </h2>
                    <span className="pc-badge pc-mono" style={{ fontSize: 11 }}>
                      {takeaways.length}
                    </span>
                  </div>
                  <PcCopyButton
                    text={takeaways.map((p, i) => `${i + 1}. ${p}`).join('\n')}
                    label="Copy all"
                    toast={toast}
                  />
                </div>
                <PcStructuredStepsList items={takeaways} />
              </div>
            )}

            {!hasEntityChecklist && mentionedEntities.length > 0 && (
              <div className="pc-section">
                <div className="pc-section-head">
                  <h2 className="pc-section-title">Found in this post</h2>
                  <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
                    {mentionedEntities.length} {mentionedEntities.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {mentionedEntities.map((ent, idx) => {
                    const st = savedEntityMap[idx] || (ent.saved ? 'saved' : null)
                    const clickable = Boolean(onOpenEntityItem)
                    return (
                      <div
                        key={`${ent.title}-${idx}`}
                        className={`pc-mention-row ${clickable ? 'is-clickable' : ''}`}
                        role={clickable ? 'button' : undefined}
                        tabIndex={clickable ? 0 : undefined}
                        onClick={clickable ? () => onOpenEntityItem(ent) : undefined}
                        onKeyDown={clickable ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            onOpenEntityItem(ent)
                          }
                        } : undefined}
                      >
                        <div className="pc-mention-thumb">
                          {ent.poster ? (
                            <img
                              src={ent.poster}
                              alt={ent.title}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <PcIcon
                              name={String(ent.kind).toLowerCase() === 'game' ? 'game' : String(ent.kind).toLowerCase() === 'book' ? 'book' : String(ent.kind).toLowerCase() === 'movie' ? 'film' : 'file'}
                              size={22}
                            />
                          )}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 700 }}>
                            {ent.title}
                          </div>
                          {ent.subtitle && (
                            <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                              {ent.subtitle}
                            </div>
                          )}
                        </div>
                        {st === 'saved' ? (
                          <span className="pc-btn g" style={{ color: 'var(--pc-ok)', cursor: 'default' }}>
                            <PcIcon name="check" size={15} />
                            Saved
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="pc-btn t"
                            disabled={st === 'saving'}
                            onClick={async (e) => {
                              e.stopPropagation()
                              setSavedEntityMap((prev) => ({ ...prev, [idx]: 'saving' }))
                              try {
                                await api.addLibraryItem({
                                  title: ent.title,
                                  url: ent.url || undefined,
                                  kind: String(ent.kind || 'article').toLowerCase(),
                                })
                                setSavedEntityMap((prev) => ({ ...prev, [idx]: 'saved' }))
                                toast?.(`Saved "${ent.title}" to Library`, 'ok')
                              } catch (err) {
                                setSavedEntityMap((prev) => ({ ...prev, [idx]: 'error' }))
                                toast?.(err?.message || 'Could not save item', 'bad')
                              }
                            }}
                          >
                            <PcIcon name="plus" size={15} />
                            {st === 'saving' ? 'Saving…' : 'Save'}
                          </button>
                        )}
                        {clickable && (
                          <span style={{ color: 'var(--pc-mute2)', display: 'inline-flex', marginLeft: 2 }}>
                            <PcIcon name="forward" size={14} />
                          </span>
                        )}
                      </div>
                    )
                  })}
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
      </PcTabPanel>
    </PcDetailShell>
  )
}
