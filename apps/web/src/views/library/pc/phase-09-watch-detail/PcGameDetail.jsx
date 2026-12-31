import React, { useState, useMemo } from 'react'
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
  PcFormattedProse,
  PcStructuredStepsList,
  usePcDetailItem,
  normalizeArray,
  normalizeEntity,
  normalizeExtraData,
  parseSummaryParts,
  extractMarkdownUrl,
  extractMarkdownSection,
  buildCuratedLinks,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import './pc-watch-detail.css'

const GAME_STATUS_OPTIONS = [
  { key: 'unstarted', label: 'Wishlist' },
  { key: 'in_progress', label: 'Playing' },
  { key: 'completed', label: 'Played' },
]

function normalizeGameProgress(val) {
  const p = String(val || '').trim().toLowerCase()
  if (['completed', 'played', 'finished', 'done'].includes(p)) return 'completed'
  if (['in_progress', 'playing', 'started'].includes(p)) return 'in_progress'
  return 'unstarted'
}

export default function PcGameDetail({
  item: initialItem,
  backLabel = null,
  onClose,
  onUpdate,
  onDelete,
  onSyntheticPatch,
  onSaveSynthetic,
  onToggleSyntheticChecked,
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
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose, onSyntheticPatch, toast })

  const [activeTab, setActiveTab] = useState('overview')
  const [savedRelatedMap, setSavedRelatedMap] = useState({})

  const entity = useMemo(() => normalizeEntity(item), [item])
  const extra = useMemo(() => normalizeExtraData(item), [item])
  const attrs = useMemo(() => (entity?.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}), [entity])

  const formatFieldVal = (val) => {
    if (Array.isArray(val)) return val.map((v) => String(v || '').trim()).filter(Boolean).join(' · ')
    if (val != null && typeof val !== 'object') return String(val).trim()
    return ''
  }

  const attr = (...keys) => {
    const sources = [item, attrs, extra, entity]
    for (const k of keys) {
      const lower = k.toLowerCase()
      for (const src of sources) {
        if (!src || typeof src !== 'object') continue
        const direct = formatFieldVal(src[k])
        if (direct) return direct
        for (const [ak, av] of Object.entries(src)) {
          if (ak.toLowerCase() === lower) {
            const formatted = formatFieldVal(av)
            if (formatted) return formatted
          }
        }
      }
    }
    return ''
  }

  const developer = attr('developer', 'publisher', 'studio') || item?.author || ''
  const genre = attr('genre', 'genres', 'category')
  const platforms = attr('platforms', 'platform')
  const release = attr('released', 'release_date', 'release', 'year')
  const score = attr('score', 'metacritic', 'rating')
  const statusVal = normalizeGameProgress(item?.progress)
  const loadingEnrich = Boolean(enriching || isProcessing)
  const _rawStatusCandidate = attr('release_status', 'game_status') || (
    !/^(ready|processing|received|enriching|failed|error)$/i.test(String(attr('status') || '').trim())
      ? attr('status')
      : ''
  )
  const rawReleaseStatus = _rawStatusCandidate
  const gameStatus = (() => {
    if (rawReleaseStatus) return rawReleaseStatus
    if (release) {
      const parsed = Date.parse(release)
      if (!Number.isNaN(parsed)) {
        return parsed > Date.now() ? 'Upcoming' : 'Released'
      }
      const yearMatch = String(release).match(/\b(19\d\d|20\d\d)\b/)
      if (yearMatch) {
        return Number(yearMatch[1]) > new Date().getFullYear() ? 'Upcoming' : 'Released'
      }
    }
    if (statusVal === 'completed') return 'Played'
    if (statusVal === 'in_progress') return 'Playing'
    return loadingEnrich ? 'Checking…' : ''
  })()
  const releaseAlertOn = Boolean(item?.remind_at)

  const effectiveUrl = useMemo(() => extractMarkdownUrl(item), [item])
  const { overview, takeaways } = useMemo(() => parseSummaryParts(item), [item])
  const description = overview || entity?.synopsis || entity?.summary || entity?.description || extractMarkdownSection(item, ['Summary', 'Overview']) || ''

  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const relatedGames = useMemo(() => {
    const raw = normalizeArray(item?.related_games).length
      ? normalizeArray(item?.related_games)
      : normalizeArray(extra?.related_games).length
        ? normalizeArray(extra?.related_games)
        : resources.filter((r) => r && String(r.type || '').toLowerCase() === 'game')
    return raw.filter((g) => g && (g.title || g.name))
  }, [item?.related_games, extra?.related_games, resources])

  const linksCount = (item?.url ? 1 : 0) + buildCuratedLinks(item, harvestedLinks).length
  const notesCount = item?.notes && String(item.notes).trim() ? 1 : 0

  const handleToggleReleaseAlert = async () => {
    if (releaseAlertOn) {
      await patchItem({ remind_at: null, remind_action: null }, 'Release alert turned off')
    } else {
      await patchItem({
        remind_at: release && !Number.isNaN(Date.parse(release)) ? new Date(release).toISOString() : new Date(Date.now() + 7 * 86400000).toISOString(),
        remind_action: `Release alert: ${item?.title || 'Game'}`,
      }, 'Release alert turned on')
    }
  }

  const handleSaveRelated = async (g, idx) => {
    const title = g.title || g.name
    setSavedRelatedMap((prev) => ({ ...prev, [idx]: 'saving' }))
    try {
      await api.addLibraryItem({
        title,
        url: g.url || undefined,
        kind: 'game',
      })
      setSavedRelatedMap((prev) => ({ ...prev, [idx]: 'saved' }))
      toast?.(`Saved "${title}" to Library`, 'ok')
    } catch (err) {
      setSavedRelatedMap((prev) => ({ ...prev, [idx]: 'error' }))
      toast?.(err?.message || 'Could not save game', 'bad')
    }
  }

  const yourNotesCard = (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">Your notes</div>
        <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{notesCount}</div>
      </div>
      <button type="button" className="pc-btn s" onClick={() => setActiveTab('notes')}>
        <PcIcon name="file" size={15} />
        Open your note
      </button>
    </div>
  )

  const glanceRows = [
    { label: 'Status', value: gameStatus },
    { label: 'Release', value: release },
    { label: 'Platforms', value: platforms },
    { label: 'Genre', value: genre },
    { label: 'Score', value: score },
  ].filter((r) => r.value)

  const subtitle = [developer, genre, platforms].filter(Boolean).join(' · ')
  const sourceCreator = item?.author || extra?.source_creator || developer || ''
  const sourceLabel = extra?.source_title || getDomain(effectiveUrl)

  return (
    <PcDetailShell
      kindLabel="Game"
      item={effectiveUrl && !item?.url ? { ...item, url: effectiveUrl } : item}
      backLabel={backLabel}
      onBack={onClose}
      onShare={handleShare}
      onOpenOriginal={() => effectiveUrl && window.open(effectiveUrl, '_blank', 'noopener,noreferrer')}
      sidebar={
        <PcDetailSidebar
          item={effectiveUrl && !item?.url ? { ...item, url: effectiveUrl } : item}
          lists={lists}
          enriching={enriching}
          onEnrich={handleEnrich}
          onToggleFavorite={handleToggleFavorite}
          onDelete={handleDelete}
          onToggleCollection={handleToggleCollection}
          onSaveSynthetic={onSaveSynthetic}
          onToggleSyntheticChecked={onToggleSyntheticChecked}
          extraCardsBefore={yourNotesCard}
        />
      }
    >
      <div className="pc-game-hero">
        <PcItemMedia item={item} fallbackIcon="game" />
      </div>

      <h1 style={{ margin: '20px 0 0', fontSize: 26, lineHeight: '32px', fontWeight: 800, letterSpacing: '-0.03em' }}>
        {item?.title || 'Untitled game'}
      </h1>
      {subtitle && (
        <div style={{ marginTop: 8, fontSize: 13, color: 'var(--pc-mute)' }}>{subtitle}</div>
      )}

      {(sourceCreator || effectiveUrl) && (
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
            {(sourceCreator || sourceLabel || 'G').charAt(0).toUpperCase()}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{sourceCreator || sourceLabel}</div>
            {sourceLabel && sourceCreator && (
              <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{sourceLabel}</div>
            )}
          </div>
          {effectiveUrl && (
            <button type="button" className="pc-btn s" onClick={() => window.open(effectiveUrl, '_blank', 'noopener,noreferrer')}>
              <PcIcon name="external" size={15} />
              Open
            </button>
          )}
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
          <div>
            <div className="pc-mono" style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--pc-mute2)' }}>
              Your status
            </div>
            <div style={{ margin: '8px 0 18px' }}>
              <PcSegmentedControl
                options={GAME_STATUS_OPTIONS}
                value={statusVal}
                width={330}
                onChange={(nextStatus) => patchItem({ progress: nextStatus }, 'Game status updated')}
              />
            </div>
          </div>

          {(loadingEnrich || glanceRows.length > 0) && (
            <div className="pc-card-compact">
              <div className="pc-card-head">
                <div className="pc-card-title">At a glance</div>
              </div>
              {loadingEnrich ? (
                <div data-testid="pc-game-glance-skeleton" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {[1, 2, 3, 4].map((idx) => (
                    <div key={idx} className="pc-kv-row">
                      <span className="pc-shimmer" style={{ height: 12, width: 72 }} />
                      <span className="pc-shimmer" style={{ height: 12, width: 110 }} />
                    </div>
                  ))}
                </div>
              ) : (
                glanceRows.map((r) => (
                  <div key={r.label} className="pc-kv-row">
                    <span className="pc-kv-label">{r.label}</span>
                    <span className="pc-kv-val">{r.value}</span>
                  </div>
                ))
              )}
            </div>
          )}

          <div className="pc-section">
            <div className="pc-section-head">
              <h2 className="pc-section-title">Release alert</h2>
            </div>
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
                    flex: 'none',
                  }}
                >
                  <PcIcon name="bell" size={17} />
                </span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>
                    {gameStatus === 'Released'
                      ? (/pc/i.test(`${item?.title || ''} ${subtitle || ''}`) && !/\bpc\b/i.test(platforms || '')
                        ? 'Tell me on PC release'
                        : 'Remind me to play')
                      : 'Tell me at release'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                    {release
                      ? `${gameStatus === 'Released' ? 'Released' : 'Expected'} ${release}`
                      : (gameStatus === 'Released' ? 'Schedule a play session' : 'No date yet')}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={releaseAlertOn}
                  aria-label="Toggle release alert"
                  className={`pc-switch ${releaseAlertOn ? 'on' : ''}`}
                  onClick={handleToggleReleaseAlert}
                >
                  <span className="pc-switch-knob" />
                </button>
              </div>
            </div>
          </div>

          {loadingEnrich && !description ? (
            <div className="pc-section" data-testid="pc-game-overview-skeleton">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Overview</h2>
              </div>
              <div className="pc-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="pc-shimmer" style={{ height: 13, width: '92%' }} />
                <div className="pc-shimmer" style={{ height: 13, width: '84%' }} />
                <div className="pc-shimmer" style={{ height: 13, width: '68%' }} />
              </div>
            </div>
          ) : description ? (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Overview</h2>
              </div>
              <div className="pc-card">
                <PcFormattedProse text={description} />
              </div>
            </div>
          ) : null}

          {takeaways.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">
                  {takeaways.length > 4 ? 'Breakdown' : 'Highlights'}
                </h2>
                <span className="pc-badge pc-mono" style={{ fontSize: 11 }}>
                  {takeaways.length}
                </span>
              </div>
              <PcStructuredStepsList items={takeaways} />
            </div>
          )}

          {item?.notes && String(item.notes).trim() && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Your notes</h2>
                <button
                  type="button"
                  className="pc-btn g"
                  style={{ height: 'auto', padding: 0, fontSize: 12.5, color: 'var(--pc-blue-ink)' }}
                  onClick={() => setActiveTab('notes')}
                >
                  Edit
                </button>
              </div>
              <button
                type="button"
                className="pc-card-compact"
                style={{ width: '100%', textAlign: 'left', padding: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12 }}
                onClick={() => setActiveTab('notes')}
              >
                <span style={{ display: 'inline-flex', width: 32, height: 32, borderRadius: 8, background: 'var(--pc-soft)', color: 'var(--pc-blue-ink)', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                  <PcIcon name="file" size={15} />
                </span>
                <span className="pc-clamp2" style={{ flex: 1, fontSize: 13.5, fontWeight: 500, color: 'var(--pc-ink)' }}>
                  {String(item.notes).trim()}
                </span>
              </button>
            </div>
          )}

          {relatedGames.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">
                  {developer ? `Also from ${developer}` : 'Related games'}
                </h2>
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                {relatedGames.map((g, idx) => {
                  const title = g.title || g.name
                  const st = savedRelatedMap[idx]
                  return (
                    <div key={idx} className="pc-mention-row">
                      <div className="pc-mention-thumb">
                        <PcIcon name="game" size={22} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 700 }}>{title}</div>
                        {g.description && (
                          <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                            {g.description}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="pc-btn t"
                        disabled={st === 'saving' || st === 'saved'}
                        onClick={() => handleSaveRelated(g, idx)}
                      >
                        <PcIcon name={st === 'saved' ? 'check' : 'plus'} size={15} />
                        {st === 'saved' ? 'Saved' : 'Save'}
                      </button>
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
    </PcDetailShell>
  )
}
