import React, { useState, useMemo } from 'react'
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
  PcLinksTab,
  PcNotesTab,
  PcItemMedia,
  PcFormattedProse,
  usePcDetailItem,
  normalizeArray,
  normalizeEntity,
  normalizeExtraData,
  parseSummaryParts,
  formatSavedDate,
  formatDurationLabel,
} from './PcDetailPrimitives.jsx'

function extractYouTubeEmbedUrl(url) {
  if (!url) return null
  const m = String(url).match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/)
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1` : null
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
  const [overviewExpanded, setOverviewExpanded] = useState(true)
  const [currentTimeSec, setCurrentTimeSec] = useState(0)
  const [savedEntityMap, setSavedEntityMap] = useState({})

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

  // Real mentioned entities from item.mentioned / item.entities / entity-typed resources
  const mentionedEntities = useMemo(() => {
    const explicit = normalizeArray(item?.mentioned).length
      ? normalizeArray(item?.mentioned)
      : normalizeArray(item?.entities).length
        ? normalizeArray(item?.entities)
        : normalizeArray(extra?.mentioned)

    if (explicit.length > 0) {
      return explicit.map((m) => ({
        title: m.title || m.name || '',
        kind: m.kind || m.type || 'Item',
        subtitle: m.subtitle || m.meta || [m.kind || m.type, m.studio || m.author].filter(Boolean).join(' · '),
        url: m.url || '',
        saved: Boolean(m.saved || m.saved_item_id),
      })).filter((m) => m.title)
    }

    const entityKinds = new Set(['game', 'movie', 'book', 'product', 'place', 'recipe', 'podcast'])
    return resources
      .filter((r) => r && entityKinds.has(String(r.type || '').toLowerCase()))
      .map((r) => ({
        title: r.title || r.name || '',
        kind: r.type || 'Item',
        subtitle: [r.type, r.detail || r.description].filter(Boolean).join(' · '),
        url: r.url || '',
        saved: Boolean(r.saved_item_id || r.saved),
      }))
      .filter((m) => m.title)
  }, [item?.mentioned, item?.entities, extra?.mentioned, resources])

  const linksCount = (item?.url ? 1 : 0) + Math.max(resources.length, harvestedLinks.length)
  const notesCount = item?.notes && String(item.notes).trim() ? 1 : 0

  const detailRows = useMemo(() => [
    { label: 'Source', value: platformLabel },
    { label: 'Creator', value: creatorName },
    { label: 'Published', value: publishedDate },
    { label: 'Length', value: durationLabel },
    { label: 'Saved', value: formatSavedDate(item) },
  ], [platformLabel, creatorName, publishedDate, durationLabel, item])

  const ytEmbed = useMemo(() => extractYouTubeEmbedUrl(item?.url), [item?.url])
  const directMediaUrl = useMemo(() => {
    if (item?.media_url || item?.video_url) return item.media_url || item.video_url
    if (item?.media_path && item?.id && api.mediaUrl) return api.mediaUrl(item.id)
    return null
  }, [item?.id, item?.media_path, item?.media_url, item?.video_url])

  const formatTimestamp = (sec) => {
    const s = Math.max(0, Math.floor(sec || 0))
    const m = Math.floor(s / 60)
    const r = s % 60
    return `${m}:${r < 10 ? '0' : ''}${r}`
  }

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
      {/* Video Hero / Player */}
      <div className={`pc-video-hero ${playing ? 'is-playing' : ''}`}>
        {playing && (directMediaUrl || ytEmbed) ? (
          <div style={{ width: '100%', height: '100%' }}>
            <LibraryVideoPlayer
              src={directMediaUrl}
              embedUrl={ytEmbed}
              isYouTube={Boolean(ytEmbed)}
              poster={item?.id && api.thumbnailUrl ? api.thumbnailUrl(item.id, { full: true }) : null}
              title={item?.title}
              fallbackUrl={item?.url}
              onTimeUpdate={(t) => setCurrentTimeSec(t)}
            />
          </div>
        ) : (
          <>
            <PcItemMedia item={item} fallbackIcon="play" autoContainPortrait />
            <button
              type="button"
              aria-label="Play video"
              className="pc-glass-dark pc-video-play-btn"
              style={{ position: 'absolute', zIndex: 2 }}
              onClick={() => {
                if (directMediaUrl || ytEmbed) setPlaying(true)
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
      {activeTab === 'overview' && (
        <div>
          <div className="pc-card">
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
            {overview ? (
              <>
                <div style={{ marginTop: 12 }}>
                  <PcFormattedProse text={overviewShort} />
                </div>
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
            ) : (
              <p style={{ margin: '10px 0 0', fontSize: 14, lineHeight: '22px', color: 'var(--pc-mute)' }}>
                {isProcessing
                  ? 'Enriching this video in the background…'
                  : (item?.capture_note || 'No summary generated yet. Click Re-enrich to summarize this video.')}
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
                <h2 className="pc-section-title">Summary</h2>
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
              <div className="pc-card" style={{ padding: '14px 20px' }}>
                {filteredTakeaways.length > 0 ? (
                  filteredTakeaways.map((point, idx) => (
                    <div key={idx} className="pc-bullet-row">
                      <span className="pc-bullet-dot" />
                      <PcFormattedProse text={point} style={{ flex: 1 }} />
                    </div>
                  ))
                ) : (
                  <div style={{ padding: '8px 0', fontSize: 13, color: 'var(--pc-mute)' }}>
                    No key takeaways extracted yet.
                  </div>
                )}
              </div>
            </div>
          )}

          {!hasEntityChecklist && mentionedEntities.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Mentioned in this video</h2>
                <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
                  {mentionedEntities.length} {mentionedEntities.length === 1 ? 'item' : 'items'}
                </span>
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                {mentionedEntities.map((ent, idx) => {
                  const st = savedEntityMap[idx] || (ent.saved ? 'saved' : null)
                  return (
                    <div key={`${ent.title}-${idx}`} className="pc-mention-row">
                      <div className="pc-mention-thumb">
                        <PcIcon
                          name={String(ent.kind).toLowerCase() === 'game' ? 'game' : 'file'}
                          size={22}
                        />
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
                          onClick={() => handleSaveMention(ent, idx)}
                        >
                          <PcIcon name="plus" size={15} />
                          {st === 'saving' ? 'Saving…' : 'Save'}
                        </button>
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
    </PcDetailShell>
  )
}
