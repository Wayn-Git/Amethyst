import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../../../../api.js'
import LibraryVideoPlayer from '../../LibraryVideoPlayer.jsx'
import {
  PcIcon,
  PcDetailShell,
  PcDetailSidebar,
  PcTabs,
  PcLinksTab,
  PcNotesTab,
  PcItemMedia,
  normalizeArray,
  buildCuratedLinks,
  usePcDetailItem,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import { scaleQuantity } from '../../../../mobile/views/recipeParser.js'
import { normalizeRecipeData } from './recipeHelpers.js'
import PcCookingMode from './PcCookingMode.jsx'
import '../phase-10-place-product-detail/phase-10.css'
import './phase-11.css'

function extractYouTubeEmbedUrl(url) {
  if (!url) return null
  const m = String(url).match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/)
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1` : null
}

export default function PcRecipeDetail({
  item: initialItem,
  onClose,
  onBack,
  onUpdate,
  onDelete,
  onAddMissingToShoppingList,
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
    patchItem,
    handleEnrich,
    handleToggleFavorite,
    handleDelete,
    handleShare,
    handleOpenOriginal,
    handleToggleCollection,
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose: handleBack, toast: notify })

  const [activeTab, setActiveTab] = useState('overview')
  const [cookingOpen, setCookingOpen] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [checkedMap, setCheckedMap] = useState({})
  const [thumbFailed, setThumbFailed] = useState(false)

  const data = useMemo(() => normalizeRecipeData(item), [item])
  const [servings, setServings] = useState(() => data?.baseServings || 4)
  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const linksCount = (item?.url ? 1 : 0) + buildCuratedLinks(item, harvestedLinks).length
  const notesCount = item?.notes && String(item.notes).trim() ? 1 : 0

  useEffect(() => {
    setThumbFailed(false)
    setPlaying(false)
    setServings(data?.baseServings || 4)
    const map = {}
    for (const entry of data?.checklist || []) {
      map[entry.text] = entry.done
    }
    setCheckedMap(map)
  }, [item?.id, data?.baseServings, data?.checklist])

  const ytEmbed = useMemo(() => extractYouTubeEmbedUrl(item?.url), [item?.url])
  const directMediaUrl = useMemo(() => {
    if (item?.media_url || item?.video_url) return item.media_url || item.video_url
    if (item?.media_path && item?.id && api.mediaUrl) return api.mediaUrl(item.id)
    return null
  }, [item?.id, item?.media_path, item?.media_url, item?.video_url])
  const canPlayInline = Boolean(directMediaUrl || ytEmbed)
  const isVertical = useMemo(() => {
    const u = String(item?.url || '').toLowerCase()
    if (item?.is_reel || item?.kind === 'reel' || u.includes('/reel/') || u.includes('/reels/') || u.includes('/shorts/') || u.includes('tiktok.')) return true
    return false
  }, [item?.is_reel, item?.kind, item?.url])

  if (!item || !data) return null

  const thumbUrl = !thumbFailed
    ? item.thumbnail_url || item.thumbnailUrl || (item.id && api.thumbnailUrl ? api.thumbnailUrl(item.id) : null)
    : null

  const toggleIngredient = async (ing) => {
    const key = ing.raw || ing.name
    const nextMap = { ...checkedMap, [key]: !checkedMap[key] }
    setCheckedMap(nextMap)
    const nextChecklist = data.ingredients.map((entry) => {
      const k = entry.raw || entry.name
      return { text: k, done: Boolean(nextMap[k]) }
    })
    await patchItem({ checklist: nextChecklist })
  }

  const checkedCount = data.ingredients.filter((ing) => checkedMap[ing.raw || ing.name]).length
  const missingIngredients = data.ingredients.filter((ing) => !checkedMap[ing.raw || ing.name])
  const hasUrl = Boolean(item.url && /^https?:\/\//i.test(item.url))

  const sourceCard = hasUrl ? (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">Source</div>
      </div>
      <div style={{ fontSize: 13, color: 'var(--pc-mute)' }}>
        {data.isReel ? 'Original reel' : data.host || 'Original link'}
      </div>
      <div style={{ marginTop: 10 }}>
        <a
          className="pc-btn s"
          style={{ textDecoration: 'none' }}
          href={item.url}
          target="_blank"
          rel="noreferrer"
        >
          <PcIcon name="external" size={15} />
          {data.isReel ? 'Open the video' : 'Open source'}
        </a>
      </div>
    </div>
  ) : null

  return (
    <>
      <PcDetailShell
        kindLabel="Recipe"
        item={item}
        onBack={handleBack}
        onShare={handleShare}
        onOpenOriginal={handleOpenOriginal}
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
            extraCardsBefore={sourceCard}
          />
        }
      >
        <div className={`pc11-hero ${isVertical ? 'is-vertical' : ''} ${playing ? 'is-playing' : ''}`}>
          {playing && canPlayInline ? (
            <>
              {isVertical && thumbUrl && (
                <img src={thumbUrl} alt="" aria-hidden="true" className="pc-media-portrait-bg" />
              )}
              <div style={{ position: 'relative', zIndex: 1, width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <LibraryVideoPlayer
                  src={directMediaUrl}
                  embedUrl={ytEmbed}
                  isVertical={isVertical}
                  autoPlay
                  title={item.title}
                  poster={thumbUrl}
                  fallbackUrl={item.url}
                />
              </div>
            </>
          ) : (
            <>
              {thumbUrl ? (
                <PcItemMedia item={item} fallbackIcon="file" autoContainPortrait enableCarousel={!directMediaUrl && !ytEmbed} />
              ) : (
                <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7 3v8a2 2 0 002 2v8M11 3v8a2 2 0 01-2 2M17 3c-2 2-2 6 0 8v10" />
                </svg>
              )}
              {canPlayInline && (
                <button
                  type="button"
                  aria-label="Play recipe video"
                  className="pc-glass-dark pc11-hero-play"
                  onClick={() => setPlaying(true)}
                >
                  <PcIcon name="play" size={20} filled />
                </button>
              )}
            </>
          )}
        </div>

        <h1 className="pc10-title">{item.title || 'Untitled recipe'}</h1>
        <div className="pc10-subtitle">{data.sourceSubtitle}</div>

        {(data.totalTime || data.serves || data.difficulty || data.cuisine || data.ingredients.length > 0) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {data.totalTime && <span className="pc-badge">{data.totalTime}</span>}
            {(data.serves || data.ingredients.length > 0) && (
              <span className="pc-badge">Serves {servings}</span>
            )}
            {data.difficulty && <span className="pc-badge">{data.difficulty}</span>}
            {data.cuisine && <span className="pc-badge">{data.cuisine}</span>}
          </div>
        )}

        {(data.steps.length > 0 || data.ingredients.length > 0) && (
          <div className="pc10-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            {data.steps.length > 0 && (
              <button
                type="button"
                className="pc-btn p"
                onClick={() => setCookingOpen(true)}
              >
                <PcIcon name="play" size={15} filled />
                Start cooking
              </button>
            )}
            {data.ingredients.length > 0 && (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 10,
                  height: 38,
                  padding: '0 10px',
                  borderRadius: 10,
                  background: 'var(--pc-surf2)',
                  border: '1px solid var(--pc-line)',
                }}
              >
                <button
                  type="button"
                  aria-label="Fewer servings"
                  className="pc-btn g"
                  style={{ height: 26, minWidth: 26, padding: 0, fontSize: 16, fontWeight: 700 }}
                  onClick={() => setServings((s) => Math.max(1, s - 1))}
                >
                  −
                </button>
                <span className="pc-mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                  {servings} {servings === 1 ? 'serving' : 'servings'}
                </span>
                <button
                  type="button"
                  aria-label="More servings"
                  className="pc-btn g"
                  style={{ height: 26, minWidth: 26, padding: 0, fontSize: 16, fontWeight: 700 }}
                  onClick={() => setServings((s) => Math.min(24, s + 1))}
                >
                  +
                </button>
              </div>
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
          <>
            {data.overview && (
              <div className="pc-card" style={{ marginBottom: 16 }}>
                <div className="pc-card-head">
                  <div className="pc-card-title">Overview</div>
                </div>
                <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', color: 'var(--pc-ink)' }}>
                  {data.overview}
                </p>
              </div>
            )}

            {data.takeaways?.length > 0 && (
              <div className="pc-card" style={{ marginBottom: 16, padding: '12px 20px' }}>
                <div className="pc-card-head" style={{ paddingTop: 4 }}>
                  <div className="pc-card-title">Notes & highlights</div>
                </div>
                {data.takeaways.map((point, idx) => (
                  <div key={idx} className="pc-bullet-row">
                    <span className="pc-bullet-dot" />
                    <span>{point}</span>
                  </div>
                ))}
              </div>
            )}

            {data.ingredients.length > 0 && (
              <div className="pc-card">
                <div className="pc-card-head">
                  <div className="pc-card-title">Ingredients</div>
                  <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                    {checkedCount} of {data.ingredients.length}
                  </div>
                </div>

                {data.ingredients.map((ing, idx) => {
                  const key = ing.raw || ing.name
                  const checked = Boolean(checkedMap[key])
                  const scaledQty = ing.qty ? scaleQuantity(ing.qty, data.baseServings || 4, servings) : ''
                  return (
                    <button
                      key={`${key}-${idx}`}
                      type="button"
                      className="pc11-ing-row"
                      aria-pressed={checked}
                      onClick={() => toggleIngredient(ing)}
                    >
                      <span className={`pc11-ing-check${checked ? ' is-checked' : ''}`}>
                        {checked && <PcIcon name="check" size={11} />}
                      </span>
                      {ing.emoji && (
                        <span aria-hidden="true" style={{ fontSize: 15, lineHeight: 1 }}>{ing.emoji}</span>
                      )}
                      <span style={{ flex: 1, fontSize: 14, fontWeight: 500 }}>{ing.name}</span>
                      {scaledQty && (
                        <span className="pc-mono" style={{ color: 'var(--pc-mute)', fontSize: 12.5 }}>
                          {scaledQty}
                        </span>
                      )}
                    </button>
                  )
                })}

                {onAddMissingToShoppingList && missingIngredients.length > 0 && (
                  <div style={{ paddingTop: 12 }}>
                    <button
                      type="button"
                      className="pc-btn t"
                      onClick={() => onAddMissingToShoppingList(missingIngredients, item)}
                    >
                      Add {missingIngredients.length} missing to shopping list
                    </button>
                  </div>
                )}
              </div>
            )}

            {data.steps.length > 0 && (
              <div className="pc-section">
                <div className="pc-section-head">
                  <h2 className="pc-section-title">Steps</h2>
                  <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
                    {data.steps.length} {data.steps.length === 1 ? 'step' : 'steps'}
                  </span>
                </div>
                <div className="pc-card" style={{ padding: '0 20px' }}>
                  {data.steps.map((st, idx) => (
                    <div key={`${idx}-${st.title}`} className="pc11-step-row">
                      <span className="pc11-step-num">{idx + 1}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600 }}>{st.title}</div>
                        {st.desc && (
                          <div style={{ fontSize: 12.5, color: 'var(--pc-mute)' }}>{st.desc}</div>
                        )}
                      </div>
                      {st.minutes > 0 && (
                        <span className="pc11-step-time">{st.minutes} min</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.ingredients.length === 0 && data.steps.length === 0 && (
              <div className="pc-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, color: 'var(--pc-mute)', fontSize: 13 }}>
                <span>No structured ingredients or steps extracted yet.</span>
                <button
                  type="button"
                  className="pc-btn s"
                  disabled={enriching}
                  onClick={handleEnrich}
                >
                  {enriching ? 'Extracting…' : 'Re-enrich'}
                </button>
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

      {cookingOpen && (
        <PcCookingMode
          title={item.title || 'Recipe'}
          steps={data.steps}
          onClose={() => setCookingOpen(false)}
        />
      )}
    </>
  )
}
