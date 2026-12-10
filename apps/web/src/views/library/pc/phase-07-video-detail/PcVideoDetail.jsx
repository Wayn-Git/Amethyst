import React, { useState, useMemo, useEffect } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { api } from '../../../../api.js'
import LibraryVideoPlayer from '../../LibraryVideoPlayer.jsx'
import { getDomain } from '../../LibraryCard.jsx'
import { formatDisplayDate } from '../../dateUtils.js'
import PcEntityChecklist from './PcEntityChecklist.jsx'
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
  normalizeEntity,
  normalizeExtraData,
  parseSummaryParts,
  formatSavedDate,
  formatDurationLabel,
  extractMediaSlides,
  buildMentionedEntities,
  buildCuratedLinks,
  isGenericFaviconUrl,
} from './PcDetailPrimitives.jsx'

function extractVideoEmbedUrl(url) {
  if (!url) return null
  const str = String(url)
  const yt = str.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/)
  if (yt) return { url: `https://www.youtube-nocookie.com/embed/${yt[1]}?autoplay=1`, isYouTube: true }
  const ig = str.match(/instagram\.com\/(?:reel|reels|tv|p)\/([A-Za-z0-9_-]+)/i)
  if (ig) return { url: `https://www.instagram.com/reel/${ig[1]}/embed/`, isYouTube: false }
  const tt = str.match(/tiktok\.com\/@[^/]+\/video\/(\d+)/i)
  if (tt) return { url: `https://www.tiktok.com/embed/v2/${tt[1]}`, isYouTube: false }
  return null
}

function isVerticalVideoItem(item, extra, detectedPortrait) {
  const url = String(item?.url || '').toLowerCase()
  if (url.includes('instagram.com/reel') || url.includes('youtube.com/shorts') || url.includes('tiktok.com')) return true
  if (extra?.is_vertical || item?.is_vertical) return true
  const w = Number(extra?.width || item?.width || 0)
  const h = Number(extra?.height || item?.height || 0)
  if (w > 0 && h > 0) return h > w
  return Boolean(detectedPortrait)
}

function extractPlatformLabel(item) {
  const url = String(item?.url || '').toLowerCase()
  if (url.includes('youtube.com') || url.includes('youtu.be')) return 'YouTube'
  if (url.includes('instagram.com')) return 'Instagram'
  if (url.includes('tiktok.com')) return 'TikTok'
  if (url.includes('vimeo.com')) return 'Vimeo'
  if (item?.app) return item.app
  return getDomain(item?.url) || 'Video'
}

export default function PcVideoDetail({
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
  const [playing, setPlaying] = useState(false)
  const [overviewExpanded, setOverviewExpanded] = useState(false)
  const [currentTimeSec, setCurrentTimeSec] = useState(0)
  const [savedEntityMap, setSavedEntityMap] = useState({})
  const [heroPortrait, setHeroPortrait] = useState(false)
  const shouldReduceMotion = useReducedMotion()

  useEffect(() => {
    setPlaying(false)
    setHeroPortrait(false)
  }, [item?.id])

  const extra = useMemo(() => normalizeExtraData(item), [item])
  const entity = useMemo(() => normalizeEntity(item), [item])
  const overviewBlock = item?.overview_block || extra?.overview_block || null
  const hasEntityChecklist = overviewBlock?.type === 'entity_checklist' && Array.isArray(overviewBlock?.items) && overviewBlock.items.length >= 2
  const { overview, takeaways } = useMemo(() => parseSummaryParts(item), [item])

  const durationLabel = useMemo(() => formatDurationLabel(item), [item])
  const platformLabel = useMemo(() => extractPlatformLabel(item), [item])
  const creatorName = item?.author || item?.creator || entity?.attributes?.creator || entity?.attributes?.channel || ''
  const publishedDate = item?.published_at ? formatDisplayDate(item.published_at) : (entity?.attributes?.published || '')

  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const mediaSlides = useMemo(() => extractMediaSlides(item), [item])

  // Unified entity resolution matching Mobile VideoDetailScreen
  const mentionedEntities = useMemo(() => buildMentionedEntities(item), [item])

  const linksCount = (item?.url ? 1 : 0) + buildCuratedLinks(item, harvestedLinks).length
  const notesCount = item?.notes && String(item.notes).trim() ? 1 : 0

  const detailRows = useMemo(() => [
    { label: 'Source', value: platformLabel },
    { label: 'Creator', value: creatorName },
    { label: 'Published', value: publishedDate },
    { label: 'Length', value: durationLabel },
    { label: 'Saved', value: formatSavedDate(item) },
  ], [platformLabel, creatorName, publishedDate, durationLabel, item])

  const videoEmbed = useMemo(() => extractVideoEmbedUrl(item?.url), [item?.url])
  const explicitVideoUrl = useMemo(() => {
    const resVideo = resources.find(
      (r) => r && String(r.type || '').toLowerCase() === 'video' && (r.url || r.remote_url)
    )
    const cand =
      item?.media_url ||
      item?.video_url ||
      extra?.video_url ||
      extra?.media_url ||
      resVideo?.url ||
      resVideo?.remote_url ||
      null
    if (cand && /\.(mp4|mov|webm|mkv)(\?|$)|^\/api\/library\//i.test(String(cand))) return cand
    if ((item?.media_path || item?.has_media) && item?.id && api.mediaUrl) return api.mediaUrl(item.id)
    return null
  }, [item?.id, item?.media_path, item?.has_media, item?.media_url, item?.video_url, extra?.video_url, extra?.media_url, resources])

  // Non-YouTube social/saved videos stream & auto-cache through /api/library/{id}/media
  const directMediaUrl = useMemo(() => {
    if (explicitVideoUrl) return explicitVideoUrl
    if (item?.id && api.mediaUrl && !videoEmbed?.isYouTube) return api.mediaUrl(item.id)
    return null
  }, [explicitVideoUrl, item?.id, videoEmbed?.isYouTube])

  const defaultHeroMode = useMemo(() => {
    if (mediaSlides.length > 1) {
      const urlStr = String(item?.url || '').toLowerCase()
      if (/instagram\.com\/p\//i.test(urlStr) || !/instagram\.com\/(?:reel|reels)\//i.test(urlStr)) {
        return 'slides'
      }
    }
    return 'video'
  }, [mediaSlides.length, item?.url])

  const [heroMode, setHeroMode] = useState(defaultHeroMode)
  const [heroRatio, setHeroRatio] = useState(null)
  useEffect(() => {
    setHeroMode(defaultHeroMode)
    setHeroRatio(null)
  }, [item?.id, defaultHeroMode])

  const hasVideoSource = Boolean(directMediaUrl || videoEmbed?.url)
  const posterUrl = (item?.thumbnail_url && !isGenericFaviconUrl(item.thumbnail_url) && !String(item.thumbnail_url).includes('/api/library/'))
    ? item.thumbnail_url
    : (item?.id && api.thumbnailUrl ? api.thumbnailUrl(item.id, { full: true }) : null)

  const isVerticalVideo = useMemo(
    () => isVerticalVideoItem(item, extra, heroPortrait),
    [item, extra, heroPortrait]
  )

  const heroBoxStyle = useMemo(() => {
    const fallbackRatio = isVerticalVideo ? 9 / 16 : 16 / 9
    const r = heroRatio || fallbackRatio
    let maxWidth = '100%'
    if (r < 0.72) maxWidth = '420px'
    else if (r < 0.94) maxWidth = '520px'
    else if (r < 1.18) maxWidth = '620px'
    return {
      width: '100%',
      maxWidth,
      aspectRatio: String(r),
      height: 'auto',
      maxHeight: '76vh',
      margin: r < 1.18 ? '0 auto' : undefined,
    }
  }, [heroRatio, isVerticalVideo])

  const formatTimestamp = (sec) => {
    const s = Math.max(0, Math.floor(sec || 0))
    const m = Math.floor(s / 60)
    const r = s % 60
    return `${m}:${r < 10 ? '0' : ''}${r}`
  }

  const showModeToggle = mediaSlides.length > 1 && hasVideoSource && (
    !/instagram\.com\/p\//i.test(String(item?.url || '')) ||
    Boolean(explicitVideoUrl || item?.media_path || item?.has_media)
  )

  const handleSaveMention = async (ent, idx) => {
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
  }

  const overviewShort = overview.length > 420 && !overviewExpanded
    ? `${overview.slice(0, 420).replace(/\s+\S*$/, '').trim()}…`
    : overview

  const checklistTitleSet = useMemo(() => {
    if (!hasEntityChecklist) return new Set()
    return new Set(
      (overviewBlock?.items || [])
        .map((it) => String(it?.title || '').trim().toLowerCase())
        .filter(Boolean)
    )
  }, [hasEntityChecklist, overviewBlock?.items])

  const filteredTakeaways = useMemo(() => {
    if (!hasEntityChecklist || checklistTitleSet.size === 0) return takeaways
    return takeaways.filter((pt) => {
      const low = String(pt || '').toLowerCase()
      for (const t of checklistTitleSet) {
        if (low.startsWith(t) || low.includes(`**${t}**`)) return false
      }
      return true
    })
  }, [hasEntityChecklist, checklistTitleSet, takeaways])

  return (
    <PcDetailShell
      kindLabel="Video"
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
      {/* Video Hero / Carousel / Player */}
      <div style={{ position: 'relative' }}>
        {showModeToggle && (
          <div className="pc-glass-dark pc-hero-mode-toggle" role="tablist" aria-label="Media view mode">
            <button
              type="button"
              role="tab"
              aria-selected={heroMode === 'slides'}
              className={`pc-hero-mode-btn ${heroMode === 'slides' ? 'active' : ''}`}
              onClick={() => { setPlaying(false); setHeroMode('slides') }}
            >
              Slides ({mediaSlides.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={heroMode === 'video'}
              className={`pc-hero-mode-btn ${heroMode === 'video' ? 'active' : ''}`}
              onClick={() => setHeroMode('video')}
            >
              Video
            </button>
          </div>
        )}

        {mediaSlides.length > 1 && (heroMode === 'slides' || !hasVideoSource) ? (
          <PcMediaCarousel
            slides={mediaSlides}
            title={item?.title}
            fallbackThumb={posterUrl}
          />
        ) : (
          <div
            className={`pc-video-hero ${isVerticalVideo ? 'is-vertical' : ''} ${playing ? 'is-playing' : ''}`}
            style={heroBoxStyle}
          >
            {playing && hasVideoSource ? (
              <div style={{ position: 'relative', zIndex: 1, width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <LibraryVideoPlayer
                  src={directMediaUrl}
                  embedUrl={videoEmbed?.url || null}
                  isYouTube={Boolean(videoEmbed?.isYouTube)}
                  isVertical={isVerticalVideo}
                  autoPlay
                  poster={posterUrl}
                  title={item?.title}
                  fallbackUrl={item?.url}
                  onTimeUpdate={(t) => setCurrentTimeSec(t)}
                  onVideoDimensions={(vw, vh) => {
                    if (vw > 0 && vh > 0) {
                      const clamped = Math.max(0.5, Math.min(2.1, vw / vh))
                      setHeroRatio(Number(clamped.toFixed(4)))
                    }
                  }}
                />
              </div>
            ) : (
              <>
                <PcItemMedia
                  item={item}
                  fallbackIcon="play"
                  autoContainPortrait
                  enableCarousel={false}
                  onMediaStatus={({ isPortrait, ratio }) => {
                    setHeroPortrait(Boolean(isPortrait))
                    if (ratio && Number.isFinite(ratio)) {
                      const clamped = Math.max(0.5, Math.min(2.1, ratio))
                      setHeroRatio(Number(clamped.toFixed(4)))
                    }
                  }}
                />
                <button
                  type="button"
                  aria-label="Play video"
                  className="pc-glass-dark pc-video-play-btn"
                  style={{ position: 'absolute', zIndex: 2 }}
                  onClick={() => {
                    if (hasVideoSource) setPlaying(true)
                    else handleOpenOriginal()
                  }}
                >
                  <PcIcon name="play" size={26} />
                </button>
                {durationLabel && (
                  <span className="pc-glass-dark pc-mono pc-duration-pill" style={{ zIndex: 2 }}>
                    {durationLabel}
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Title & Creator row */}
      <h1 style={{ margin: '20px 0 0', fontSize: 26, lineHeight: '32px', fontWeight: 800, letterSpacing: '-0.03em' }}>
        {item?.title || 'Untitled video'}
      </h1>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14 }}>
        <span
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            background: 'var(--pc-surf3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 700,
            fontSize: 13,
          }}
        >
          {(creatorName || platformLabel || 'V').charAt(0).toUpperCase()}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>
            {creatorName || platformLabel}
          </div>
          <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
            {[platformLabel, publishedDate, 'Video'].filter(Boolean).join(' · ')}
          </div>
        </div>
        {item?.url && (
          <button type="button" className="pc-btn s" onClick={handleOpenOriginal}>
            <PcIcon name="external" size={15} />
            Open
          </button>
        )}
      </div>

      {/* Tabs */}
      <PcTabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'links', label: 'Links', count: linksCount },
          { id: 'notes', label: 'Notes', count: notesCount },
        ]}
      />

      {/* Tab Content */}
      <PcTabPanel tabKey={activeTab}>
        {activeTab === 'overview' && (
          <div>
            <div className="pc-card">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div
                  className="pc-mono"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 11,
                    fontWeight: 600,
                    color: 'var(--pc-blue-ink)',
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                  }}
                >
                  <PcIcon name="spark" size={13} />
                  Executive overview
                </div>
                <PcCopyButton text={overview} label="Copy" toast={toast} />
              </div>
              {overview ? (
                <>
                  <AnimatePresence initial={false} mode="wait">
                    <motion.div
                      key={overviewExpanded ? 'expanded' : 'collapsed'}
                      initial={shouldReduceMotion ? false : { opacity: 0.7 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0.7 }}
                      transition={{ duration: shouldReduceMotion ? 0.05 : 0.18, ease: [0.16, 1, 0.3, 1] }}
                      style={{ marginTop: 12, overflow: 'hidden' }}
                    >
                      <PcFormattedProse text={overviewShort} />
                    </motion.div>
                  </AnimatePresence>
                  {overview.length > 420 && (
                    <div style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="pc-btn g"
                        style={{ height: 'auto', padding: 0, color: 'var(--pc-blue-ink)', fontSize: 13 }}
                        onClick={() => setOverviewExpanded((v) => !v)}
                      >
                        {overviewExpanded ? 'Show less' : 'Show more'}
                      </button>
                    </div>
                  )}
                </>
              ) : (enriching || isProcessing) ? (
                <div data-testid="pc-video-overview-skeleton" style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                  <div className="pc-shimmer" style={{ height: 13, width: '94%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '86%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '70%' }} />
                </div>
              ) : (
                <p style={{ margin: '10px 0 0', fontSize: 14, lineHeight: '22px', color: 'var(--pc-mute)' }}>
                  {item?.capture_note || 'No summary generated yet. Click Re-enrich to summarize this video.'}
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

            {(!hasEntityChecklist || filteredTakeaways.length > 0) && (
              <div className="pc-section">
                <div className="pc-section-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <h2 className="pc-section-title">
                      {overviewBlock?.type === 'steps' || filteredTakeaways.length > 5 ? 'Full breakdown' : 'Key takeaways'}
                    </h2>
                    {filteredTakeaways.length > 0 && (
                      <span className="pc-badge pc-mono" style={{ fontSize: 11 }}>
                        {filteredTakeaways.length}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {filteredTakeaways.length > 0 && (
                      <PcCopyButton
                        text={filteredTakeaways.map((p, i) => `${i + 1}. ${p}`).join('\n')}
                        label="Copy all"
                        toast={toast}
                      />
                    )}
                    <button
                      type="button"
                      className="pc-btn g"
                      style={{ height: 28 }}
                      onClick={handleEnrich}
                      disabled={enriching}
                    >
                      <PcIcon name="refresh" size={15} />
                      {enriching ? 'Enriching…' : 'Re-enrich'}
                    </button>
                  </div>
                </div>
                  {filteredTakeaways.length > 0 ? (
                    <PcStructuredStepsList items={filteredTakeaways} />
                  ) : (
                    <div className="pc-card" style={{ padding: '14px 20px' }}>
                      <div style={{ padding: '8px 0', fontSize: 13, color: 'var(--pc-mute)' }}>
                        No key takeaways extracted yet.
                      </div>
                    </div>
                  )}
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
                            onClick={(e) => {
                              e.stopPropagation()
                              handleSaveMention(ent, idx)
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
          <PcNotesTab
            item={item}
            onPatchItem={patchItem}
            showTimestamp
            currentTimestamp={formatTimestamp(currentTimeSec)}
          />
        )}
      </PcTabPanel>
    </PcDetailShell>
  )
}
