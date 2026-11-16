import { useState, useMemo } from 'react'
import { LibraryThumbnail } from '../../thumbnailLoader.jsx'
import { INK, MUTED, BLUE, DEEP_BLUE, CARD_SHADOW } from './tokens.js'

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
}) {
  const [activeTab, setActiveTab] = useState('overview')
  const [isRead, setIsRead] = useState(Boolean(item.is_read || item.read_at))
  const [userNote, setUserNote] = useState(item.notes || '')
  const [savingNote, setSavingNote] = useState(false)
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const [isAddingTag, setIsAddingTag] = useState(false)
  const [newTagText, setNewTagText] = useState('')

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
    if (Array.isArray(item.takeaways) && item.takeaways.length > 0) {
      rawList = item.takeaways
    } else if (typeof item.takeaways === 'string' && item.takeaways.trim()) {
      rawList = item.takeaways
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
  }, [item.takeaways, item.summary, summaryText])

  const tagList = useMemo(() => {
    if (Array.isArray(item.tags)) return item.tags.filter(Boolean)
    if (typeof item.tags === 'string' && item.tags.trim()) {
      return item.tags.split(/[, ]+/).filter(Boolean)
    }
    return ['#reading', '#article']
  }, [item.tags])

  const domain = useMemo(() => {
    if (item.domain || item.site_name) return item.domain || item.site_name
    if (!item.url) return 'tikvib.com'
    try {
      return new URL(item.url).hostname.replace(/^www\./, '')
    } catch {
      return 'tikvib.com'
    }
  }, [item.domain, item.site_name, item.url])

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

  const linksCount = (item.url ? 1 : 0) + resources.length
  const notesCount = userNote ? 1 : 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', boxSizing: 'border-box' }}>
      {/* Hero Banner with ARTICLE badge */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 190,
          borderRadius: 32,
          overflow: 'hidden',
          background: '#3D4663',
          boxShadow: CARD_SHADOW,
        }}
      >
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <LibraryThumbnail item={item} />
        </div>

        <span
          className="libi-glass-tint"
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            height: 36,
            padding: '0 14px',
            borderRadius: 18,
            color: '#fff',
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: '.08em',
            display: 'flex',
            alignItems: 'center',
          }}
        >
          {item.kind === 'post' ? 'POST' : 'ARTICLE'}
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
          {/* Quick Summary Card */}
          <div
            className="libi-card"
            style={{
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              boxSizing: 'border-box',
              minWidth: 0,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13,
                  fontWeight: 700,
                  letterSpacing: '.07em',
                  textTransform: 'uppercase',
                  color: '#0A55C4',
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={isEnriching ? 'libi-spin' : ''}
                >
                  <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
                </svg>
                {isEnriching ? 'Synthesizing with AI…' : 'Quick summary'}
              </div>
              {isEnriching && (
                <span style={{ fontSize: 12, fontWeight: 700, color: '#0A55C4' }}>
                  Updating…
                </span>
              )}
            </div>

            {isEnriching ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 0 6px' }}>
                <div className="libi-shimmer" style={{ height: 16, width: '92%', borderRadius: 8 }} />
                <div className="libi-shimmer" style={{ height: 16, width: '100%', borderRadius: 8 }} />
                <div className="libi-shimmer" style={{ height: 16, width: '74%', borderRadius: 8 }} />
              </div>
            ) : (
              <>
                {summaryExpanded ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {summaryParagraphs.map((para, idx) => (
                      <p
                        key={idx}
                        style={{
                          margin: 0,
                          fontSize: 17,
                          lineHeight: '26px',
                          color: '#2C2C2E',
                          wordBreak: 'break-word',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {formatInlineMarkdown(para)}
                      </p>
                    ))}
                  </div>
                ) : (
                  <p
                    style={{
                      margin: 0,
                      fontSize: 17,
                      lineHeight: '26px',
                      color: '#2C2C2E',
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {summaryParagraphs.length > 0
                      ? formatInlineMarkdown(summaryParagraphs.join(' '))
                      : '[A two or three sentence summary of the article appears here once it has been enriched.]'}
                  </p>
                )}

                {(summaryText.length > 130 || summaryParagraphs.length > 1) && (
                  <button
                    type="button"
                    onClick={() => setSummaryExpanded((prev) => !prev)}
                    style={{
                      alignSelf: 'flex-start',
                      marginTop: 6,
                      height: 40,
                      padding: 0,
                      border: 0,
                      background: 'transparent',
                      color: '#0A55C4',
                      fontSize: 16,
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      cursor: 'pointer',
                    }}
                  >
                    {summaryExpanded ? 'Show less' : 'Show more'}
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d={summaryExpanded ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
                    </svg>
                  </button>
                )}
              </>
            )}
          </div>

          {/* Key Takeaways Section */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              margin: '10px 0 2px',
            }}
          >
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
              Key takeaways
            </h2>
            {onReEnrich && (
              <button
                type="button"
                onClick={onReEnrich}
                disabled={isEnriching}
                style={{
                  height: 40,
                  padding: '0 16px',
                  borderRadius: 20,
                  border: 0,
                  background: isEnriching ? '#D3E3FD' : '#E4EDFC',
                  color: '#0A55C4',
                  fontSize: 14,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: isEnriching ? 'default' : 'pointer',
                  opacity: isEnriching ? 0.8 : 1,
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={isEnriching ? 'libi-spin' : ''}
                >
                  <path d="M20 12a8 8 0 11-2.6-5.9M20 4v5h-5" />
                </svg>
                {isEnriching ? 'Enriching…' : 'Re-enrich'}
              </button>
            )}
          </div>

          <div
            className="libi-card"
            style={{
              padding: '6px 16px',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              minWidth: 0,
            }}
          >
            {isEnriching ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '12px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: '#0B5FD9', opacity: 0.6 }} />
                  <div className="libi-shimmer" style={{ height: 16, width: '85%', borderRadius: 8 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: '#0B5FD9', opacity: 0.6 }} />
                  <div className="libi-shimmer" style={{ height: 16, width: '92%', borderRadius: 8 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: '#0B5FD9', opacity: 0.6 }} />
                  <div className="libi-shimmer" style={{ height: 16, width: '68%', borderRadius: 8 }} />
                </div>
              </div>
            ) : (
              takeaways.map((point, i) => {
                const isLast = i === takeaways.length - 1
                return (
                  <div
                    key={i}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 12,
                      padding: '10px 0',
                      borderBottom: isLast ? 'none' : '1px solid #ECECF0',
                    }}
                  >
                    <span
                      style={{
                        flex: 'none',
                        marginTop: 9,
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        background: '#0B5FD9',
                      }}
                    />
                    <span style={{ fontSize: 16, lineHeight: '25px', color: '#2C2C2E', flex: 1, minWidth: 0, wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                      {formatInlineMarkdown(point)}
                    </span>
                  </div>
                )
              })
            )}
          </div>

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
                <div style={{ width: 52, height: 52, borderRadius: 16, background: '#E4EDFC', color: '#0A55C4', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
                  </svg>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">{item.title || 'Original source'}</div>
                  <div style={{ fontSize: 14, color: '#636366', marginTop: 2 }} className="libi-clip">{domain || item.url}</div>
                </div>
                <span style={{ padding: '5px 11px', borderRadius: 12, background: '#E3F3E9', color: '#12663A', fontSize: 12, fontWeight: 700, flex: 'none' }}>
                  Original
                </span>
              </div>
            </div>
          )}

          {resources.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '8px 0 12px' }}>
                <h2 style={{ margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: '#636366' }}>
                  Referenced resources
                </h2>
                <span style={{ fontSize: 14, color: '#636366' }}>{resources.length}</span>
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
                {resources.map((res, i) => {
                  const isLast = i === resources.length - 1
                  const meta = getResourceMeta(res, item.url)
                  const title = res.title || res.name || res.url
                  const detail = res.detail || res.description || (res.url && !res.url.includes(title) ? res.url : '')
                  return (
                    <div
                      key={i}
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
                      <div style={{ width: 48, height: 48, borderRadius: 15, background: meta.iconBg, color: meta.iconColor, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                        {meta.isVideo ? (
                          <svg width="26" height="20" viewBox="0 0 26 20" aria-hidden="true">
                            <rect width="26" height="20" rx="6" fill="#E32D2D" />
                            <path d="M10.5 6l6 4-6 4z" fill="#fff" />
                          </svg>
                        ) : meta.isGame ? (
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="7" width="18" height="11" rx="5" />
                            <path d="M8 10v4M6 12h4M15.5 11h.01M18 13.5h.01" />
                          </svg>
                        ) : (
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="9" />
                            <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
                          </svg>
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">{title}</div>
                        {detail ? <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }} className="libi-clip">{detail}</div> : null}
                      </div>
                      <span style={{ flex: 'none', padding: '4px 10px', borderRadius: 11, background: meta.badgeBg, color: meta.badgeColor, fontSize: 12, fontWeight: 700 }}>
                        {meta.badgeText}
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
