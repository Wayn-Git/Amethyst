import { useState, useMemo } from 'react'
import { api } from '../../../api.js'
import { LibraryThumbnail, useItemThumbnail } from '../../thumbnailLoader.jsx'
import { INK, MUTED, BLUE, DEEP_BLUE, CARD_SHADOW } from './tokens.js'
import { getLinkPlatform, RealLinkIcon } from '../../linkIcons.jsx'
import GenerativeSummaryCard from './GenerativeSummaryCard.jsx'
import MobileEntityChecklist from './MobileEntityChecklist.jsx'
import { dedupeEntityEntries, dedupeStoreLinks } from './entityDedup.js'

function formatDate(dateVal) {
  if (!dateVal) return 'Yesterday'
  try {
    const d = new Date(dateVal)
    if (isNaN(d.getTime())) return String(dateVal)
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return String(dateVal)
  }
}

/**
 * Categorize links for icons & badges matching VideoLinks.dc.html
 */
function getResourceMeta(res, itemUrl) {
  const url = (res.url || '').toLowerCase()
  const type = (res.type || '').toLowerCase()

  const isVideo = type === 'video' || url.includes('youtube.com') || url.includes('youtu.be') || url.includes('vimeo')
  const isGame = type === 'game' || url.includes('steampowered') || url.includes('ign.com')
  const isPerson = type === 'person' || type === 'creator' || type === 'author'
  const isTool = type === 'tool' || type === 'software' || url.includes('github.com')
  const isMovie = type === 'movie' || type === 'film' || type === 'series'

  let badgeText = 'Site'
  let badgeBg = '#E4EDFC'
  let badgeColor = '#0A55C4'
  let iconBg = '#E4EDFC'
  let iconColor = '#0A55C4'

  if (isVideo) {
    badgeText = type === 'video' ? 'Video' : 'Other'
    badgeBg = '#ECECF0'
    badgeColor = '#3A3A3C'
    iconBg = '#F8E6E6'
    iconColor = '#E32D2D'
  } else if (isGame) {
    badgeText = 'Game'
    badgeBg = '#DDF1F3'
    badgeColor = '#0B5560'
    iconBg = '#DDF1F3'
    iconColor = '#0B5560'
  } else if (isPerson) {
    badgeText = 'Person'
    badgeBg = '#ECECF0'
    badgeColor = '#3A3A3C'
    iconBg = '#F2F2F7'
    iconColor = '#3A3A3C'
  } else if (isMovie) {
    badgeText = 'Movie'
    badgeBg = '#FEF3C7'
    badgeColor = '#B45309'
    iconBg = '#FEF3C7'
    iconColor = '#B45309'
  } else if (isTool) {
    badgeText = 'Tool'
    badgeBg = '#F3E8FF'
    badgeColor = '#7E22CE'
    iconBg = '#F3E8FF'
    iconColor = '#7E22CE'
  }

  return {
    isVideo,
    isGame,
    isPerson,
    isMovie,
    isTool,
    badgeText,
    badgeBg,
    badgeColor,
    iconBg,
    iconColor,
  }
}

/**
 * Formats inline Markdown: **bold**, *italic*, `code`, [link](url)
 * Safely returns React elements without dangerous HTML.
 */
function formatInlineMarkdown(str) {
  if (!str) return null
  const regex = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g
  const tokens = []
  let lastIndex = 0
  let match
  let key = 0

  while ((match = regex.exec(str)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(str.substring(lastIndex, match.index))
    }
    if (match[2]) {
      tokens.push(<strong key={key++} style={{ fontWeight: 700, color: '#151517' }}>{match[2]}</strong>)
    } else if (match[3]) {
      tokens.push(<em key={key++}>{match[3]}</em>)
    } else if (match[4]) {
      tokens.push(
        <code key={key++} style={{ background: '#E5E5EA', padding: '1px 5px', borderRadius: 4, fontSize: '0.9em' }}>
          {match[4]}
        </code>
      )
    } else if (match[5] && match[6]) {
      tokens.push(
        <a key={key++} href={match[6]} target="_blank" rel="noopener noreferrer" style={{ color: '#0B5FD9', textDecoration: 'underline' }}>
          {match[5]}
        </a>
      )
    }
    lastIndex = regex.lastIndex
  }
  if (lastIndex < str.length) {
    tokens.push(str.substring(lastIndex))
  }
  return tokens.length > 0 ? tokens : str
}

export default function PostArticleScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onOpenLink,
  onReEnrich,
  showToast,
  onNavigateToEntity,
}) {
  const [activeTab, setActiveTab] = useState('overview')
  const [activeSlide, setActiveSlide] = useState(0)
  const [isRead, setIsRead] = useState(Boolean(item.is_read || item.read_at))
  const [userNote, setUserNote] = useState(item.notes || '')
  const [savingNote, setSavingNote] = useState(false)
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const [isAddingTag, setIsAddingTag] = useState(false)
  const [newTagText, setNewTagText] = useState('')

  // Multi-image slides / carousel extraction
  const slides = useMemo(() => {
    let resList = item.resources
    if (typeof resList === 'string') {
      try { resList = JSON.parse(resList) } catch {}
    }
    const slideRes = (Array.isArray(resList) ? resList : []).filter(
      (r) => r && typeof r === 'object' && (r.type === 'slide' || r.type === 'image' || (typeof r.url === 'string' && /\.(jpg|jpeg|png|webp)(\?|$)/i.test(r.url)))
    )
    return slideRes.map((s, idx) => {
      const slideIdx = s.index !== undefined ? s.index : idx
      let sUrl = s.url
      if (!sUrl || (!sUrl.startsWith('http') && !sUrl.startsWith('/api/'))) {
        sUrl = api?.slideUrl ? api.slideUrl(item.id, slideIdx) : s.url
      }
      return {
        url: sUrl,
        remoteUrl: s.remote_url || (s.url && s.url.startsWith('http') ? s.url : null),
        index: slideIdx,
      }
    })
  }, [item.id, item.resources])

  const isVertical = useMemo(() => {
    if (item.is_vertical || item.kind === 'reel' || item.type === 'reel') return true
    const u = (item.url || '').toLowerCase()
    const ar = (item.aspect_ratio || item.metadata?.aspect_ratio || item.meta?.aspect_ratio || '').toLowerCase()
    if (ar === 'portrait' || ar === 'vertical' || ar === '9:16' || ar === '4:5' || ar === '9/16' || ar === '4/5') return true
    if (u.includes('pinterest.com') || u.includes('pin.it') || u.includes('/reel/') || u.includes('/reels/') || u.includes('/shorts/') || u.includes('tiktok.com')) return true
    const w = item.width || item.meta?.width || item.metadata?.width
    const h = item.height || item.meta?.height || item.metadata?.height
    if (w && h && Number(h) > Number(w)) return true
    return false
  }, [item])

  const isSquare = useMemo(() => {
    const ar = (item.aspect_ratio || item.metadata?.aspect_ratio || item.meta?.aspect_ratio || '').toLowerCase()
    if (ar === '1:1' || ar === '1/1' || ar === 'square') return true
    const w = item.width || item.meta?.width || item.metadata?.width
    const h = item.height || item.meta?.height || item.metadata?.height
    if (w && h && Number(w) === Number(h)) return true
    return Boolean(
      (item.url && item.url.includes('instagram.com') && !isVertical) ||
      slides.length > 1
    )
  }, [item, isVertical, slides.length])

  const summaryParagraphs = useMemo(() => {
    const raw = item.summary || item.executive_summary || ''
    if (!raw) return []
    const match = raw.match(/(?:Executive Overview|Quick Summary|Summary):\s*([\s\S]+?)(?=\n\n(?:Key Takeaways|Comprehensive Analysis|Takeaways)|$)/i)
    const cut = match ? match[1].trim() : raw.split(/\n\n(?:Key Takeaways|Comprehensive Analysis|Takeaways):/i)[0]
    const cleaned = cut.replace(/^(?:Executive Overview|Quick Summary|Summary):\s*/i, '').trim()
    if (!cleaned) return []
    return cleaned.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  }, [item.summary, item.executive_summary])

  const summaryText = summaryParagraphs.join('\n\n')

  const takeaways = useMemo(() => {
    const normSummary = (summaryText || '').toLowerCase().trim()
    let rawList = []
    const sourceTakeaways = item.takeaways || item.extra_data?.overview_block?.takeaways
    if (Array.isArray(sourceTakeaways) && sourceTakeaways.length > 0) {
      rawList = sourceTakeaways
    } else if (typeof sourceTakeaways === 'string' && sourceTakeaways.trim()) {
      rawList = sourceTakeaways
        .split('\n')
        .map((s) => s.replace(/^[-•*]\s*|\d+\.\s*/, '').trim())
        .filter(Boolean)
    } else if (item.summary) {
      const lines = item.summary.split('\n').map((l) => l.trim()).filter(Boolean)
      const bullets = lines
        .filter((l) => /^[-•*]|\d+\./.test(l))
        .map((l) => l.replace(/^[-•*]\s*|\d+\.\s*/, '').trim())
      if (bullets.length > 0) {
        rawList = bullets
      } else {
        const sentences = item.summary
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 15)
        if (sentences.length > 1) rawList = sentences.slice(0, 4)
      }
    }

    const deduplicated = rawList.filter((t) => {
      const clean = String(t || '').toLowerCase().trim()
      return clean && clean !== normSummary && !normSummary.includes(clean)
    })
    if (deduplicated.length > 0) return deduplicated

    return [
      'A structured breakdown of this article will appear once enriched.',
      'Key arguments, takeaways, and referenced tools are extracted automatically.',
      'Audio synthesis and reader views are available.',
    ]
  }, [item.takeaways, item.extra_data, item.summary, summaryText])

  const tagList = useMemo(() => {
    if (Array.isArray(item.tags)) return item.tags.filter(Boolean)
    if (typeof item.tags === 'string' && item.tags.trim()) {
      return item.tags.split(/[, ]+/).filter(Boolean)
    }
    return ['#reading', '#article']
  }, [item.tags])

  const domain = useMemo(() => {
    if (item.domain || item.site_name || item.site) return item.domain || item.site_name || item.site
    if (!item.url) return item.author || 'Article'
    try {
      return new URL(item.url).hostname.replace(/^www\./, '')
    } catch {
      return item.author || 'Article'
    }
  }, [item.domain, item.site_name, item.site, item.url, item.author])

  const savedDate = useMemo(() => {
    return item.time_ago || formatDate(item.consumed_on || item.created_at)
  }, [item.time_ago, item.consumed_on, item.created_at])

  const handleToggleRead = async () => {
    const nextRead = !isRead
    setIsRead(nextRead)
    try {
      await onUpdate?.(item.id, { is_read: nextRead, read_at: nextRead ? new Date().toISOString() : null })
      showToast?.(nextRead ? 'Marked as read' : 'Marked as unread')
    } catch {
      setIsRead(!nextRead)
      showToast?.('Could not update status', 'error')
    }
  }

  const handleSaveNotes = async () => {
    setSavingNote(true)
    try {
      await onUpdate?.(item.id, { notes: userNote })
      showToast?.('Notes saved')
    } catch {
      showToast?.('Could not save notes', 'error')
    } finally {
      setSavingNote(false)
    }
  }

  const handleAddTag = async () => {
    if (!newTagText.trim()) {
      setIsAddingTag(false)
      return
    }
    const clean = newTagText.trim().replace(/^#/, '')
    const nextTags = [...tagList, clean]
    setIsAddingTag(false)
    setNewTagText('')
    try {
      await onUpdate?.(item.id, { tags: nextTags })
      showToast?.(`Tag #${clean} added`)
    } catch {
      showToast?.('Could not add tag', 'error')
    }
  }

  const dedupedResources = useMemo(() => {
    const raw = (Array.isArray(resources) && resources.length > 0)
      ? resources
      : (Array.isArray(item.resources) ? item.resources : [])
    const filtered = raw.filter(
      (r) => r && (r.url || r.name || r.title) && !(r.url && String(r.url).startsWith('/api/library/')),
    )
    return dedupeEntityEntries(filtered)
  }, [resources, item.resources])

  const hasEntityChecklist = useMemo(() => {
    let extra = item.extra_data
    if (typeof extra === 'string') {
      try { extra = JSON.parse(extra) } catch { extra = {} }
    }
    const ob = item.overview_block || extra?.overview_block
    return Boolean(ob?.type === 'entity_checklist' && Array.isArray(ob?.items) && ob.items.length >= 2)
  }, [item.overview_block, item.extra_data])

  const foundItems = useMemo(() => {
    const list = []
    let ent = item.entity || item.extra_data?.entity
    if (typeof ent === 'string' && ent.trim()) {
      try { ent = JSON.parse(ent) } catch {}
    }
    if (ent && (ent.title || ent.name) && !String(ent.title || ent.name).toLowerCase().startsWith('list of')) {
      const rawType = String(ent.type || ent.category || item.category || item.kind || 'entity').toLowerCase()
      const kind = ['hardware', 'gear', 'gadget'].includes(rawType) ? 'product' : rawType
      list.push({
        id: ent.id || `ent-${item.id}`,
        title: ent.title || ent.name,
        subtitle: ent.subtitle || kind.charAt(0).toUpperCase() + kind.slice(1),
        kind,
        poster: ent.poster || ent.cover || item.thumbnail_url || item.thumbnailUrl,
        url: ent.actions?.[0]?.url || item.url,
        entity: ent,
        rawItem: item,
      })
    }

    dedupedResources.forEach((r, idx) => {
      const type = String(r.type || '').toLowerCase()
      const title = String(r.name || r.title || '').trim()
      if (!title || title.toLowerCase().startsWith('list of') || title.toLowerCase().startsWith('category:')) return
      if (['movie', 'show', 'film', 'series', 'book', 'game', 'place', 'product', 'restaurant', 'tool', 'hardware', 'gear', 'gadget'].includes(type)) {
        const normalizedType = ['hardware', 'gear', 'gadget'].includes(type) ? 'product' : (type === 'series' || type === 'film' ? 'movie' : type)
        list.push({
          id: `res-${idx}`,
          title,
          subtitle: normalizedType.charAt(0).toUpperCase() + normalizedType.slice(1),
          kind: normalizedType,
          poster: r.poster || r.image || r.thumbnail || item.thumbnail_url,
          url: r.url,
          rawItem: item,
          resource: r,
          entity: { title, category: normalizedType, ...(r.entity || {}), ...r },
        })
      }
    })

    const deduped = dedupeEntityEntries(list)
    const productEntries = deduped.filter((entry) => entry.kind === 'product')
    if (productEntries.length === 1) {
      const storeLinks = dedupedResources
        .filter((r) => {
          const rt = String(r?.type || '').toLowerCase()
          const ru = String(r?.url || '')
          return ['link', 'site', 'store', 'other', 'product'].includes(rt) &&
            /^https?:\/\//i.test(ru) &&
            /(?:amazon|amzn|bestbuy|walmart|target|ebay|bhphotovideo|newegg|costco|apple\.com)/i.test(ru)
        })
        .map((r) => ({ label: r.detail || r.name || '', url: r.url, kind: 'store' }))
      if (storeLinks.length > 0) {
        const target = productEntries[0]
        target.entity = {
          ...(target.entity || {}),
          actions: dedupeStoreLinks([...(target.entity?.actions || []), ...storeLinks]),
        }
      }
    }
    return deduped
  }, [item, dedupedResources])

  const linksCount = (item.url ? 1 : 0) + dedupedResources.length
  const notesCount = userNote ? 1 : 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', boxSizing: 'border-box' }}>
      {/* Dynamic Sized Post / Article Hero Banner */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: (isVertical || isSquare) ? 440 : '100%',
          aspectRatio: isVertical ? '4 / 5' : isSquare ? '1 / 1' : '16 / 9',
          maxHeight: isVertical ? 'min(68vh, 520px)' : isSquare ? 'min(58vh, 440px)' : 'none',
          margin: (isVertical || isSquare) ? '0 auto' : '0',
          borderRadius: 28,
          overflow: 'hidden',
          background: '#1F2433',
          boxShadow: CARD_SHADOW,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {slides.length > 1 ? (
          <>
            <img
              src={slides[activeSlide]?.url}
              alt={item.title || 'Slide'}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
              }}
              onError={(e) => {
                const rem = slides[activeSlide]?.remoteUrl
                if (rem && e.currentTarget.src !== rem) {
                  e.currentTarget.src = rem
                }
              }}
            />

            {/* Slide Navigation Buttons */}
            {activeSlide > 0 && (
              <button
                type="button"
                aria-label="Previous slide"
                className="libi-glass-dark"
                onClick={(e) => {
                  e.stopPropagation()
                  setActiveSlide((prev) => Math.max(0, prev - 1))
                }}
                style={{
                  position: 'absolute',
                  left: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  border: 0,
                  color: '#fff',
                  fontSize: 22,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 3,
                }}
              >
                ‹
              </button>
            )}

            {activeSlide < slides.length - 1 && (
              <button
                type="button"
                aria-label="Next slide"
                className="libi-glass-dark"
                onClick={(e) => {
                  e.stopPropagation()
                  setActiveSlide((prev) => Math.min(slides.length - 1, prev + 1))
                }}
                style={{
                  position: 'absolute',
                  right: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  border: 0,
                  color: '#fff',
                  fontSize: 22,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 3,
                }}
              >
                ›
              </button>
            )}

            {/* Slide Counter Pill */}
            <span
              className="libi-glass-dark"
              style={{
                position: 'absolute',
                right: 14,
                top: 14,
                padding: '4px 10px',
                borderRadius: 12,
                color: '#fff',
                fontSize: 12,
                fontWeight: 700,
                zIndex: 3,
              }}
            >
              {activeSlide + 1} / {slides.length}
            </span>

            {/* Dot Indicators */}
            <div
              style={{
                position: 'absolute',
                bottom: 14,
                left: '50%',
                transform: 'translateX(-50%)',
                display: 'flex',
                gap: 5,
                zIndex: 3,
              }}
            >
              {slides.map((_, i) => (
                <span
                  key={i}
                  style={{
                    width: i === activeSlide ? 16 : 6,
                    height: 6,
                    borderRadius: 3,
                    background: i === activeSlide ? '#fff' : 'rgba(255,255,255,0.4)',
                    transition: 'all 0.2s ease',
                  }}
                />
              ))}
            </div>
          </>
        ) : slides.length === 1 ? (
          <>
            <img
              src={slides[0].url}
              alt={item.title || 'Image'}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                zIndex: 1,
              }}
              onError={(e) => {
                const rem = slides[0].remoteUrl
                if (rem && e.currentTarget.src !== rem) {
                  e.currentTarget.src = rem
                }
              }}
            />
          </>
        ) : (
          <>
            {/* Standard Single Thumbnail with Centering */}
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1 }}>
              <LibraryThumbnail item={item} />
            </div>

            {/* Non-blank fallback surface */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                textAlign: 'center',
                gap: 8,
                zIndex: 0,
                background: 'linear-gradient(180deg, #242c3d 0%, #151a24 100%)',
              }}
            >
              <div
                style={{
                  width: 54,
                  height: 54,
                  borderRadius: 18,
                  background: 'rgba(255,255,255,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#fff',
                }}
              >
                <RealLinkIcon url={item.url} explicitType={item.kind} size={28} />
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#fff', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.title || domain}
              </div>
            </div>
          </>
        )}

        <span
          className="libi-glass-tint"
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            height: 34,
            padding: '0 13px',
            borderRadius: 17,
            color: '#fff',
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: '.08em',
            display: 'flex',
            alignItems: 'center',
            zIndex: 3,
          }}
        >
          {item.kind === 'post' ? 'POST' : isVertical ? 'PORTRAIT' : 'ARTICLE'}
        </span>
      </div>

      {/* Title & Metadata */}
      <div style={{ padding: 0 }}>
        <h1
          style={{
            margin: '4px 0 0',
            fontSize: 28,
            lineHeight: '34px',
            fontWeight: 800,
            letterSpacing: '-0.03em',
            color: INK,
          }}
        >
          {item.title || item.url || 'Untitled save'}
        </h1>

        <div style={{ margin: '6px 0 0', fontSize: 15, color: '#636366' }}>
          {item.kind === 'post' ? 'Post' : 'Article'} · {domain} · Saved {savedDate}
        </div>

        {/* Read Original & Mark as Read Buttons */}
        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          {item.url && (
            <button
              type="button"
              onClick={() => onOpenLink?.(item.url)}
              style={{
                flex: 1,
                height: 52,
                borderRadius: 26,
                border: 0,
                background: '#0B5FD9',
                color: '#fff',
                fontSize: 17,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                boxShadow: 'inset 0 1.5px 0 rgba(255,255,255,.5),0 10px 24px rgba(11,95,217,.3)',
                cursor: 'pointer',
              }}
            >
              Read original
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 17L17 7M9 7h8v8" />
              </svg>
            </button>
          )}

          <button
            type="button"
            aria-label="Mark as read"
            className="libi-glass"
            onClick={handleToggleRead}
            style={{
              flex: 'none',
              width: 52,
              height: 52,
              borderRadius: 26,
              border: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: isRead ? '#0B5FD9' : '#151517',
              cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M8 12.5l3 3 5-6" />
            </svg>
          </button>
        </div>
      </div>

      {/* Tabs Row */}
      <div
        style={{
          display: 'flex',
          background: 'rgba(118,118,128,.12)',
          padding: 3,
          borderRadius: 20,
          marginTop: 2,
        }}
      >
        {[
          { id: 'overview', label: 'Overview' },
          { id: 'links', label: 'Links', count: linksCount },
          { id: 'notes', label: 'Notes', count: notesCount },
        ].map((tab) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              style={{
                flex: 1,
                height: 44,
                borderRadius: 16,
                border: 0,
                background: selected ? '#fff' : 'transparent',
                boxShadow: selected ? '0 2px 8px rgba(0,0,0,.14)' : 'none',
                color: selected ? INK : '#48484A',
                fontSize: 16,
                fontWeight: selected ? 700 : 500,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: 'pointer',
              }}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
              {tab.count !== undefined && (
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    padding: '2px 9px',
                    borderRadius: 10,
                    background: selected ? '#E5E5EA' : 'rgba(118,118,128,.16)',
                    color: '#3A3A3C',
                  }}
                >
                  {tab.count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* TAB: OVERVIEW */}
      {activeTab === 'overview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Generative Summary & Structured Concept Cards with One-Tap Copy */}
          <GenerativeSummaryCard
            item={item}
            isEnriching={isEnriching}
            onReEnrich={onReEnrich}
            showToast={showToast}
          />

          <MobileEntityChecklist
            item={item}
            onUpdate={onUpdate}
            onNavigateToEntity={onNavigateToEntity}
            showToast={showToast}
          />

          {!hasEntityChecklist && foundItems.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 4 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 2px' }}>
                <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
                  Found in this post
                </h2>
                <span style={{ fontSize: 13, color: '#636366', fontWeight: 600 }}>
                  {foundItems.length} {foundItems.length === 1 ? 'thing' : 'things'}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {foundItems.map((fi, idx) => (
                  <div
                    key={fi.id || idx}
                    className="libi-card"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14,
                      padding: '12px 14px',
                      borderRadius: 18,
                      background: '#FFFFFF',
                      border: '1px solid rgba(0,0,0,0.06)',
                      boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                      cursor: 'pointer',
                      minWidth: 0,
                    }}
                    onClick={() => {
                      if (onNavigateToEntity) {
                        onNavigateToEntity(fi)
                      } else if (fi.url) {
                        onOpenLink?.(fi.url)
                      }
                    }}
                  >
                    <div
                      style={{
                        flex: 'none',
                        width: 54,
                        height: 54,
                        borderRadius: 14,
                        overflow: 'hidden',
                        background: '#1F2937',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        position: 'relative',
                      }}
                    >
                      {fi.poster ? (
                        <img
                          src={fi.poster}
                          alt={fi.title}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          onError={(e) => { e.currentTarget.style.display = 'none' }}
                        />
                      ) : null}
                      <span style={{ color: '#fff', fontSize: 18, fontWeight: 700 }}>
                        {(fi.title || 'E')[0].toUpperCase()}
                      </span>
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 700, color: INK, letterSpacing: '-0.01em' }} className="libi-clip">
                        {fi.title}
                      </div>
                      <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }} className="libi-clip">
                        {fi.subtitle || fi.kind || 'Entity'}
                      </div>
                    </div>

                    <div style={{ flex: 'none', color: '#8E8E93', display: 'flex', alignItems: 'center' }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Details Table */}
          <div style={{ margin: '10px 0 2px' }}>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
              Details
            </h2>
          </div>

          <div
            className="libi-card"
            style={{
              padding: '4px 16px',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              minWidth: 0,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #ECECF0', fontSize: 16 }}>
              <span style={{ color: '#636366' }}>Type</span>
              <span style={{ fontWeight: 600, color: INK }}>{item.kind === 'post' ? 'Social Post' : 'Article'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #ECECF0', fontSize: 16 }}>
              <span style={{ color: '#636366' }}>Site</span>
              <span style={{ fontWeight: 600, color: INK }}>{domain}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', fontSize: 16 }}>
              <span style={{ color: '#636366' }}>Saved</span>
              <span style={{ fontWeight: 600, color: INK }}>{savedDate}</span>
            </div>
          </div>
        </div>
      )}

      {/* TAB: LINKS */}
      {activeTab === 'links' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {item.url && (
            <div>
              <h2 style={{ margin: '8px 0 12px', fontSize: 13, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: '#636366' }}>
                Source link
              </h2>
              {(() => {
                const plat = getLinkPlatform(item.url, item.kind)
                return (
                  <div
                    className="libi-card"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '12px 16px',
                      cursor: 'pointer',
                      boxSizing: 'border-box',
                      minWidth: 0,
                    }}
                    onClick={() => onOpenLink?.(item.url)}
                  >
                    <div style={{ width: 52, height: 52, borderRadius: 16, background: plat.iconBg, color: plat.iconColor, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                      <RealLinkIcon url={item.url} explicitType={item.kind} size={26} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">{item.title || 'Original source'}</div>
                      <div style={{ fontSize: 14, color: '#636366', marginTop: 2 }} className="libi-clip">{domain || item.url}</div>
                    </div>
                    <span style={{ padding: '5px 11px', borderRadius: 12, background: plat.badgeBg, color: plat.badgeColor, fontSize: 12, fontWeight: 700, flex: 'none' }}>
                      {plat.badgeText}
                    </span>
                  </div>
                )
              })()}
            </div>
          )}

          {dedupedResources.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '8px 0 12px' }}>
                <h2 style={{ margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: '#636366' }}>
                  Referenced resources
                </h2>
                <span style={{ fontSize: 14, color: '#636366' }}>{dedupedResources.length}</span>
              </div>
              <div
                className="libi-card"
                style={{
                  padding: '4px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  boxSizing: 'border-box',
                  minWidth: 0,
                }}
              >
                {dedupedResources.map((res, i) => {
                  const isLast = i === dedupedResources.length - 1
                  const plat = getLinkPlatform(res.url, res.type)
                  const title = res.title || res.name || res.url
                  const detail = res.detail || res.description || (res.url && !res.url.includes(title) ? res.url : '')
                  return (
                    <div
                      key={res.url || res.name || i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '10px 0',
                        borderBottom: isLast ? 'none' : '1px solid #ECECF0',
                        color: INK,
                        minHeight: 48,
                        cursor: res.url ? 'pointer' : 'default',
                        minWidth: 0,
                      }}
                      onClick={() => res.url && onOpenLink?.(res.url)}
                    >
                      <div style={{ width: 48, height: 48, borderRadius: 15, background: plat.iconBg, color: plat.iconColor, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                        <RealLinkIcon url={res.url} explicitType={res.type} size={24} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">{title}</div>
                        {detail ? <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }} className="libi-clip">{detail}</div> : null}
                      </div>
                      <span style={{ flex: 'none', padding: '4px 10px', borderRadius: 11, background: plat.badgeBg, color: plat.badgeColor, fontSize: 12, fontWeight: 700 }}>
                        {plat.badgeText}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: NOTES */}
      {activeTab === 'notes' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Tags Section */}
          <div>
            <h2 style={{ margin: '8px 0 12px', fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
              Tags
            </h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              {tagList.map((tag, i) => {
                const displayTag = tag.startsWith('#') ? tag : `#${tag}`
                return (
                  <span
                    key={i}
                    style={{
                      height: 42,
                      padding: '0 16px',
                      borderRadius: 21,
                      background: '#151517',
                      color: '#fff',
                      fontSize: 15,
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    {displayTag}
                  </span>
                )
              })}

              {isAddingTag ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="text"
                    autoFocus
                    placeholder="New tag..."
                    value={newTagText}
                    onChange={(e) => setNewTagText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddTag()
                      if (e.key === 'Escape') setIsAddingTag(false)
                    }}
                    style={{
                      height: 42,
                      padding: '0 14px',
                      borderRadius: 21,
                      border: '1.5px solid #0B5FD9',
                      fontSize: 15,
                      fontWeight: 600,
                      outline: 'none',
                      background: '#fff',
                      color: INK,
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleAddTag}
                    style={{
                      height: 42,
                      padding: '0 16px',
                      borderRadius: 21,
                      border: 0,
                      background: '#0B5FD9',
                      color: '#fff',
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: 'pointer',
                    }}
                  >
                    Add
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="libi-dashed"
                  onClick={() => setIsAddingTag(true)}
                  style={{
                    height: 42,
                    padding: '0 16px',
                    borderRadius: 21,
                    border: '1.5px dashed #AEAEB8',
                    background: 'transparent',
                    color: '#0A55C4',
                    fontSize: 15,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  + Tag
                </button>
              )}
            </div>
          </div>

          {/* Private Notes Section */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '14px 0 12px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
                  Private notes
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, fontSize: 13, color: '#636366' }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="5" y="11" width="14" height="9" rx="2" />
                    <path d="M8 11V8a4 4 0 018 0v3" />
                  </svg>
                  Only you can see these
                </div>
              </div>

              <button
                type="button"
                disabled={savingNote}
                onClick={handleSaveNotes}
                style={{
                  height: 44,
                  padding: '0 18px',
                  borderRadius: 22,
                  border: 0,
                  color: '#fff',
                  fontSize: 15,
                  fontWeight: 700,
                  background: '#0B5FD9',
                  boxShadow: 'inset 0 1.5px 0 rgba(255,255,255,.5),0 8px 18px rgba(11,95,217,.3)',
                  cursor: savingNote ? 'default' : 'pointer',
                  opacity: savingNote ? 0.7 : 1,
                }}
              >
                {savingNote ? 'Saving…' : 'Save note'}
              </button>
            </div>

            <div
              className="libi-card"
              style={{
                overflow: 'hidden',
                boxSizing: 'border-box',
                minWidth: 0,
              }}
            >
              <textarea
                placeholder="Add your personal thoughts or private notes here…"
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                style={{
                  display: 'block',
                  boxSizing: 'border-box',
                  width: '100%',
                  height: 150,
                  padding: '14px 16px',
                  border: 0,
                  outline: 0,
                  resize: 'none',
                  background: 'transparent',
                  fontFamily: 'inherit',
                  fontSize: 16,
                  lineHeight: '25px',
                  color: '#151517',
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
