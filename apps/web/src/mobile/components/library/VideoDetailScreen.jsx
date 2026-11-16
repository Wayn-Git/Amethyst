import { useState, useMemo } from 'react'
import { LibraryThumbnail } from '../../thumbnailLoader.jsx'
import { INK, MUTED, BLUE, DEEP_BLUE, CARD_SHADOW } from './tokens.js'

function formatDuration(val) {
  if (!val) return null
  if (typeof val === 'number') {
    if (val <= 0) return null
    const hrs = Math.floor(val / 3600)
    const mins = Math.floor((val % 3600) / 60)
    const secs = Math.floor(val % 60)
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`
    }
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`
  }
  if (typeof val === 'string' && val.trim()) {
    if (/^\d+$/.test(val.trim())) {
      return formatDuration(parseInt(val.trim(), 10))
    }
    return val.trim()
  }
  return null
}

function formatDate(dateVal) {
  if (!dateVal) return null
  try {
    const d = new Date(dateVal)
    if (isNaN(d.getTime())) return String(dateVal)
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return String(dateVal)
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
      // **bold**
      tokens.push(
        <strong key={key++} style={{ fontWeight: 700, color: '#151517' }}>
          {match[2]}
        </strong>
      )
    } else if (match[3]) {
      // *italic*
      tokens.push(<em key={key++}>{match[3]}</em>)
    } else if (match[4]) {
      // `code`
      tokens.push(
        <code
          key={key++}
          style={{
            background: 'rgba(0,0,0,0.06)',
            padding: '2px 6px',
            borderRadius: 6,
            fontSize: '0.9em',
            fontFamily: 'monospace',
          }}
        >
          {match[4]}
        </code>
      )
    } else if (match[5] && match[6]) {
      // [text](url)
      tokens.push(
        <a
          key={key++}
          href={match[6]}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: '#0B5FD9', textDecoration: 'underline' }}
          onClick={(e) => e.stopPropagation()}
        >
          {match[5]}
        </a>
      )
    }
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < str.length) {
    tokens.push(str.substring(lastIndex))
  }
  return tokens
}

/**
 * Parse real library summary string into narrative overview + structured takeaways.
 */
function parseSummaryAndTakeaways(summaryRaw, explicitTakeaways) {
  if (Array.isArray(explicitTakeaways) && explicitTakeaways.length > 0) {
    const rawSum = summaryRaw ? summaryRaw.replace(/^(?:Executive Overview|Quick Summary|Summary):\s*/i, '').trim() : ''
    const paras = rawSum ? rawSum.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean) : []
    return {
      paragraph: rawSum,
      paragraphs: paras.length > 0 ? paras : (rawSum ? [rawSum] : []),
      takeaways: explicitTakeaways.map((t) => (typeof t === 'string' ? t.trim() : String(t))),
    }
  }

  if (!summaryRaw) {
    return { paragraph: '', paragraphs: [], takeaways: [] }
  }

  let cleaned = summaryRaw.trim()
  // Clean noisy YouTube transcript headers if present before Executive Overview
  const execMatch = reMatchKeyword(cleaned)
  if (execMatch) {
    cleaned = execMatch
  }

  // Split narrative from analysis / takeaways sections
  const sectionSplitRegex = /\n*(?:Practical Takeaways & Recommendations|Key Takeaways|Comprehensive Analysis|Key Points|Takeaways):\s*/i
  const parts = cleaned.split(sectionSplitRegex)
  let narrative = parts[0] ? parts[0].trim() : ''

  // Filter out any standalone bullet lines from narrative paragraph
  const narrativeParagraphs = []
  const bulletLinesFromNarrative = []

  // Split on double newlines to preserve real paragraph structure
  const rawParagraphs = narrative.split(/\n\s*\n/)
  for (const rawP of rawParagraphs) {
    const pLines = []
    for (const line of rawP.split('\n')) {
      const trimmed = line.trim()
      if (/^(?:[-*•]|\*\*\s*•|\d+\.)/.test(trimmed)) {
        bulletLinesFromNarrative.push(trimmed)
      } else if (trimmed) {
        pLines.push(trimmed)
      }
    }
    if (pLines.length > 0) {
      narrativeParagraphs.push(pLines.join(' '))
    }
  }

  const rawTakeaways = []
  if (parts.length > 1) {
    for (let i = 1; i < parts.length; i++) {
      const sect = parts[i].trim()
      const lines = sect.split(/\n+|\s+(?=\*\*\s*[•\d])/)
      for (const l of lines) {
        const trimmed = l.trim()
        if (trimmed) rawTakeaways.push(trimmed)
      }
    }
  }
  rawTakeaways.push(...bulletLinesFromNarrative)

  const cleanedTakeaways = []
  for (const t of rawTakeaways) {
    let tClean = t.trim()
    if (tClean.startsWith('** •')) {
      tClean = '**' + tClean.slice(4).trim()
    } else if (tClean.startsWith('**•')) {
      tClean = '**' + tClean.slice(3).trim()
    } else {
      tClean = tClean.replace(/^[ \t]*[-•][ \t]*|^[ \t]*\*(?!\*)[ \t]*/, '').trim()
    }
    if (tClean) {
      cleanedTakeaways.push(tClean)
    }
  }

  const filteredTakeaways = cleanedTakeaways.filter(
    (t) => t.toLowerCase().trim() !== narrative.toLowerCase().trim()
  )

  return {
    paragraph: narrativeParagraphs.join('\n\n'),
    paragraphs: narrativeParagraphs,
    takeaways: filteredTakeaways,
  }
}

function reMatchKeyword(str) {
  const m = str.match(/(?:Executive Overview|Quick Summary|Summary):\s*([\s\S]+)/i)
  return m ? m[1].trim() : null
}

function getResourceMeta(res, itemUrl) {
  const url = (res?.url || '').trim()
  const type = (res?.type || '').toLowerCase()
  const isVideo = type === 'video' || /youtube\.com|youtu\.be|vimeo\.com/i.test(url)
  const isGame = type === 'game' || /steampowered\.com|playstation\.com|xbox\.com|nintendo\.com|itch\.io/i.test(url)
  const isPerson = type === 'person' || type === 'author' || type === 'channel'
  const isTool = type === 'tool' || type === 'product' || type === 'app'
  const isMovie = type === 'movie' || type === 'film' || type === 'series'
  const isSite = type === 'site' || type === 'link' || (!isVideo && !isGame && !isPerson && !isTool && !isMovie)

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
  } else if (type === 'other') {
    badgeText = 'Other'
    badgeBg = '#ECECF0'
    badgeColor = '#3A3A3C'
    iconBg = '#F2F2F7'
    iconColor = '#636366'
  }

  return {
    isVideo,
    isGame,
    isPerson,
    isMovie,
    isTool,
    isSite,
    badgeText,
    badgeBg,
    badgeColor,
    iconBg,
    iconColor,
  }
}

export default function VideoDetailScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onOpenLink,
  onReEnrich,
  showToast,
}) {
  const [activeTab, setActiveTab] = useState('overview') // 'overview' | 'links' | 'notes'
  const [userNote, setUserNote] = useState(item.notes || '')
  const [savingNote, setSavingNote] = useState(false)
  const [summaryExpanded, setSummaryExpanded] = useState(true)
  const [savedEntities, setSavedEntities] = useState(new Set())
  const [isAddingLink, setIsAddingLink] = useState(false)
  const [newLinkUrl, setNewLinkUrl] = useState('')
  const [newLinkTitle, setNewLinkTitle] = useState('')
  const [isAddingTag, setIsAddingTag] = useState(false)
  const [newTagText, setNewTagText] = useState('')

  // Duration: formatted only from real duration_seconds or duration string
  const durationFormatted = useMemo(() => {
    return formatDuration(item.duration_seconds || item.duration)
  }, [item.duration_seconds, item.duration])

  // Creator & Channel (real data only)
  const creatorName = useMemo(() => {
    return item.author || item.creator || item.channel || item.entity?.attributes?.Author || ''
  }, [item.author, item.creator, item.channel, item.entity])

  // Platform & Source
  const sourceName = useMemo(() => {
    if (item.site) return item.site
    if (item.platform) return item.platform
    if (item.url) {
      try {
        const host = new URL(item.url).hostname.replace(/^www\./, '')
        if (host.includes('youtube.com') || host.includes('youtu.be')) return 'YouTube'
        if (host.includes('instagram.com')) return 'Instagram'
        if (host.includes('tiktok.com')) return 'TikTok'
        if (host.includes('twitter.com') || host.includes('x.com')) return 'X'
        return host
      } catch {
        return 'Web Video'
      }
    }
    return 'Web Video'
  }, [item.site, item.platform, item.url])

  // Source metadata for icons & badges
  const sourceMeta = useMemo(() => {
    return getResourceMeta({ url: item.url, type: item.kind }, item.url)
  }, [item.url, item.kind])

  // Published date (real data only)
  const publishedDate = useMemo(() => {
    return formatDate(item.published_on || item.published_at || item.consumed_on || item.created_at)
  }, [item.published_on, item.published_at, item.consumed_on, item.created_at])

  // Parsed Summary narrative and key takeaways from real item data
  const { paragraph: summaryText, paragraphs: summaryParagraphs = [], takeaways = [] } = useMemo(() => {
    return parseSummaryAndTakeaways(item.summary || item.executive_summary || '', item.takeaways)
  }, [item.summary, item.executive_summary, item.takeaways])

  // Real resources array
  const realResources = useMemo(() => {
    if (Array.isArray(resources) && resources.length > 0) return resources
    if (Array.isArray(item.resources) && item.resources.length > 0) return item.resources
    if (typeof item.resources === 'string' && item.resources.trim()) {
      try {
        const parsed = JSON.parse(item.resources)
        if (Array.isArray(parsed)) return parsed
      } catch {}
    }
    return []
  }, [resources, item.resources])

  // Real mentioned entities (only real items, no fake games)
  const mentionedEntities = useMemo(() => {
    if (Array.isArray(item.mentioned) && item.mentioned.length > 0) return item.mentioned
    if (Array.isArray(item.entities) && item.entities.length > 0) return item.entities
    // Check if resources contains entity types (games, movies, books, products, tools)
    const entityTypes = ['game', 'movie', 'book', 'product', 'tool', 'place', 'restaurant', 'hardware', 'software']
    const matched = realResources.filter((r) => r.type && entityTypes.includes(r.type.toLowerCase()))
    if (matched.length > 0) return matched
    return []
  }, [item.mentioned, item.entities, realResources])

  // Real tags list
  const tagList = useMemo(() => {
    if (Array.isArray(item.tags) && item.tags.length > 0) return item.tags
    if (typeof item.tags === 'string' && item.tags.trim()) {
      try {
        const parsed = JSON.parse(item.tags)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      } catch {}
      return item.tags.split(',').map((t) => t.trim()).filter(Boolean)
    }
    return []
  }, [item.tags])

  const linksCount = (item.url ? 1 : 0) + realResources.length
  const notesCount = userNote.trim() ? 1 : 0

  const handleSaveNotes = async () => {
    setSavingNote(true)
    try {
      await onUpdate?.(item.id, { notes: userNote })
      showToast?.('Notes saved')
    } catch {
      showToast?.('Could not save notes')
    } finally {
      setSavingNote(false)
    }
  }

  const toggleSaveEntity = (id) => {
    setSavedEntities((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
        showToast?.('Removed from saved')
      } else {
        next.add(id)
        showToast?.('Saved to your Library')
      }
      return next
    })
  }

  const handleAddLinkSubmit = async () => {
    if (!newLinkUrl.trim()) return
    const newRes = {
      type: 'site',
      name: newLinkTitle.trim() || newLinkUrl.trim(),
      title: newLinkTitle.trim() || newLinkUrl.trim(),
      url: newLinkUrl.trim(),
      detail: 'Added link',
    }
    try {
      const updated = [...realResources, newRes]
      await onUpdate?.(item.id, { resources: updated })
      showToast?.('Link added')
      setNewLinkUrl('')
      setNewLinkTitle('')
      setIsAddingLink(false)
    } catch {
      showToast?.('Could not add link')
    }
  }

  const handleAddTag = async () => {
    if (!newTagText.trim()) return
    const formatted = newTagText.trim().startsWith('#') ? newTagText.trim() : `#${newTagText.trim()}`
    const updated = [...tagList, formatted]
    try {
      await onUpdate?.(item.id, { tags: updated })
      showToast?.('Tag added')
      setNewTagText('')
      setIsAddingTag(false)
    } catch {
      showToast?.('Could not add tag')
    }
  }

  const insertTimestamp = () => {
    const ts = durationFormatted ? `[${durationFormatted}] ` : '[00:00] '
    setUserNote((prev) => (prev ? `${prev}\n${ts}` : ts))
  }

  const insertChecklist = () => {
    setUserNote((prev) => (prev ? `${prev}\n[ ] ` : '[ ] '))
  }

  const insertBullet = () => {
    setUserNote((prev) => (prev ? `${prev}\n• ` : '• '))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', boxSizing: 'border-box' }}>
      {/* Video Player / Thumbnail Hero Banner */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 190,
          borderRadius: 30,
          overflow: 'hidden',
          background: '#2B3040',
          boxShadow: CARD_SHADOW,
        }}
      >
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <LibraryThumbnail item={item} />
        </div>

        {/* Play Button */}
        {item.url && (
          <button
            type="button"
            aria-label="Play video"
            className="libi-glass"
            onClick={() => onOpenLink?.(item.url)}
            style={{
              position: 'absolute',
              left: '50%',
              top: '52%',
              transform: 'translate(-50%, -50%)',
              width: 76,
              height: 76,
              borderRadius: 38,
              border: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              cursor: 'pointer',
            }}
          >
            <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 3 }}>
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
          </button>
        )}

        {/* Real Video Duration Badge (only if available) */}
        {durationFormatted && (
          <span
            className="libi-glass-dark"
            style={{
              position: 'absolute',
              right: 16,
              bottom: 16,
              padding: '5px 12px',
              borderRadius: 14,
              fontSize: 14,
              fontWeight: 600,
              color: '#fff',
            }}
          >
            {durationFormatted}
          </span>
        )}
      </div>

      {/* Title & Author Info */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 0, minWidth: 0 }}>
        <h1
          style={{
            margin: 0,
            fontSize: 24,
            lineHeight: '31px',
            fontWeight: 800,
            letterSpacing: '-0.025em',
            color: INK,
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
          }}
        >
          {item.title || item.url || 'Untitled video'}
        </h1>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <div
            style={{
              flex: 'none',
              width: 46,
              height: 46,
              borderRadius: 23,
              background: '#151517',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: 17,
            }}
          >
            {(creatorName || sourceName || 'V')[0].toUpperCase()}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            {creatorName ? (
              <div style={{ fontSize: 16, fontWeight: 700, color: INK }} className="libi-clip">
                {creatorName}
              </div>
            ) : null}
            <div style={{ fontSize: 14, color: '#636366', marginTop: 1 }} className="libi-clip">
              {sourceName}
              {publishedDate ? ` · ${publishedDate}` : ''}
              {' · Video'}
            </div>
          </div>

          {item.url && (
            <button
              type="button"
              onClick={() => onOpenLink?.(item.url)}
              style={{
                flex: 'none',
                height: 42,
                padding: '0 18px',
                borderRadius: 21,
                border: 0,
                background: '#E4EDFC',
                color: '#0A55C4',
                fontSize: 15,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
              }}
            >
              Open
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 17L17 7M9 7h8v8" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Tabs Row: Overview, Links, Notes */}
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
                transition: 'all 0.18s ease',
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          {/* Card 1: SUMMARY */}
          {(summaryText || isEnriching) ? (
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
                  {isEnriching ? 'Synthesizing with AI…' : 'Summary'}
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
                        : ''}
                    </p>
                  )}

                  {(summaryText.length > 110 || summaryParagraphs.length > 1) && (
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
          ) : null}

          {/* Card 2: KEY TAKEAWAYS */}
          {(takeaways.length > 0 || isEnriching) && (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  margin: '8px 0 2px',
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
                          minWidth: 0,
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
                        <span
                          style={{
                            fontSize: 16,
                            lineHeight: '25px',
                            color: '#2C2C2E',
                            flex: 1,
                            minWidth: 0,
                            wordBreak: 'break-word',
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {formatInlineMarkdown(point)}
                        </span>
                      </div>
                    )
                  })
                )}
              </div>
            </>
          )}

          {/* Card 3: MENTIONED IN THIS VIDEO (real entities only) */}
          {mentionedEntities.length > 0 && (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  margin: '8px 0 2px',
                }}
              >
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
                  Mentioned in this video
                </h2>
                <span style={{ fontSize: 14, color: '#636366' }}>
                  {mentionedEntities.length} {mentionedEntities.length === 1 ? 'item' : 'items'}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {mentionedEntities.map((ent, idx) => {
                  const entId = ent.id || ent.title || ent.name || idx
                  const isSaved = ent.saved || savedEntities.has(entId)
                  const title = ent.name || ent.title
                  const detail = ent.detail || ent.description || ent.category || [ent.type, ent.developer || ent.author].filter(Boolean).join(' · ')

                  return (
                    <div
                      key={idx}
                      className="libi-card"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: 12,
                        cursor: ent.url ? 'pointer' : 'default',
                        boxSizing: 'border-box',
                        minWidth: 0,
                      }}
                      onClick={() => ent.url && onOpenLink?.(ent.url)}
                    >
                      <div
                        style={{
                          flex: 'none',
                          width: 68,
                          height: 68,
                          borderRadius: 18,
                          background: ent.bg || (idx % 2 === 0 ? '#0c4a54' : '#103a8a'),
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#fff',
                        }}
                      >
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="7" width="18" height="11" rx="5" />
                          <path d="M8 10v4M6 12h4M15.5 11h.01M18 13.5h.01" />
                        </svg>
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 16, fontWeight: 650, letterSpacing: '-0.01em', color: INK }} className="libi-clip">
                          {title}
                        </div>
                        {detail ? (
                          <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }} className="libi-clip">
                            {detail}
                          </div>
                        ) : null}
                      </div>

                      {ent.url ? (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#636366" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M9 5l7 7-7 7" />
                        </svg>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleSaveEntity(entId)
                          }}
                          style={{
                            flex: 'none',
                            height: 40,
                            padding: '0 16px',
                            borderRadius: 20,
                            border: 0,
                            background: isSaved ? '#E3F3E9' : '#E4EDFC',
                            color: isSaved ? '#12663A' : '#0A55C4',
                            fontSize: 14,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          {isSaved ? 'Saved' : 'Save'}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {/* Card 4: DETAILS TABLE (real metadata only) */}
          <div style={{ margin: '8px 0 2px' }}>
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: (creatorName || publishedDate || durationFormatted) ? '1px solid #ECECF0' : 'none', fontSize: 16 }}>
              <span style={{ color: '#636366' }}>Source</span>
              <span style={{ fontWeight: 600, color: INK }}>{sourceName}</span>
            </div>

            {creatorName ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: (publishedDate || durationFormatted) ? '1px solid #ECECF0' : 'none', fontSize: 16 }}>
                <span style={{ color: '#636366' }}>Creator</span>
                <span style={{ fontWeight: 600, color: INK, maxWidth: '65%', textAlign: 'right' }} className="libi-clip">
                  {creatorName}
                </span>
              </div>
            ) : null}

            {publishedDate ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: durationFormatted ? '1px solid #ECECF0' : 'none', fontSize: 16 }}>
                <span style={{ color: '#636366' }}>Published</span>
                <span style={{ fontWeight: 600, color: INK }}>{publishedDate}</span>
              </div>
            ) : null}

            {durationFormatted ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', fontSize: 16 }}>
                <span style={{ color: '#636366' }}>Length</span>
                <span style={{ fontWeight: 600, color: INK }}>{durationFormatted}</span>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* TAB: LINKS */}
      {activeTab === 'links' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          {/* Source Link Section */}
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
                <div
                  style={{
                    flex: 'none',
                    width: 52,
                    height: 52,
                    borderRadius: 16,
                    background: sourceMeta.iconBg,
                    color: sourceMeta.iconColor,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {sourceMeta.isVideo ? (
                    <svg width="28" height="20" viewBox="0 0 26 20" aria-hidden="true">
                      <rect width="26" height="20" rx="6" fill="#E32D2D" />
                      <path d="M10.5 6l6 4-6 4z" fill="#fff" />
                    </svg>
                  ) : sourceMeta.isGame ? (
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
                  <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">
                    {item.title || 'Original video'}
                  </div>
                  <div style={{ fontSize: 14, color: '#636366', marginTop: 2 }} className="libi-clip">
                    {item.site || sourceName}
                  </div>
                </div>

                <span style={{ flex: 'none', padding: '5px 11px', borderRadius: 12, background: '#E3F3E9', color: '#12663A', fontSize: 12, fontWeight: 700 }}>
                  Original
                </span>
              </div>
            </div>
          )}

          {/* Referenced Resources Section */}
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '8px 0 12px' }}>
              <h2 style={{ margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: '#636366' }}>
                Referenced resources
              </h2>
              <span style={{ fontSize: 14, color: '#636366' }}>
                {realResources.length}
              </span>
            </div>

            {realResources.length > 0 ? (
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
                {realResources.map((res, i) => {
                  const isLast = i === realResources.length - 1
                  const meta = getResourceMeta(res, item.url)
                  const title = res.name || res.title || res.url
                  const detail = res.detail || res.description || (res.url && !res.url.includes(title) ? res.url : '')

                  return (
                    <div
                      key={res.id || i}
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
                      <div
                        style={{
                          flex: 'none',
                          width: 48,
                          height: 48,
                          borderRadius: 15,
                          background: meta.iconBg,
                          color: meta.iconColor,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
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
                        ) : meta.isPerson ? (
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="8" r="4" />
                            <path d="M6 20v-2a6 6 0 0 1 12 0v2" />
                          </svg>
                        ) : meta.isMovie ? (
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18" />
                            <path d="M7 2v20M17 2v20M2 12h20M2 7h5M2 17h5M17 17h5M17 7h5" />
                          </svg>
                        ) : (
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="9" />
                            <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
                          </svg>
                        )}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">
                          {title}
                        </div>
                        {detail ? (
                          <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }} className="libi-clip">
                            {detail}
                          </div>
                        ) : null}
                      </div>

                      <span style={{ flex: 'none', padding: '4px 10px', borderRadius: 11, background: meta.badgeBg, color: meta.badgeColor, fontSize: 12, fontWeight: 700 }}>
                        {meta.badgeText}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="libi-card" style={{ padding: '24px 16px', textAlign: 'center', color: MUTED }}>
                No referenced links extracted for this video
              </div>
            )}

            {/* Add a link inline form / button */}
            {isAddingLink ? (
              <div className="libi-card" style={{ padding: 16, marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <input
                  type="url"
                  placeholder="Paste URL (https://...)"
                  value={newLinkUrl}
                  onChange={(e) => setNewLinkUrl(e.target.value)}
                  className="libi-fld"
                />
                <input
                  type="text"
                  placeholder="Link Title (optional)"
                  value={newLinkTitle}
                  onChange={(e) => setNewLinkTitle(e.target.value)}
                  className="libi-fld"
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                  <button
                    type="button"
                    onClick={() => setIsAddingLink(false)}
                    style={{ height: 40, padding: '0 16px', borderRadius: 20, border: 0, background: '#E5E5EA', color: INK, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddLinkSubmit}
                    style={{ height: 40, padding: '0 18px', borderRadius: 20, border: 0, background: '#0B5FD9', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Save link
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="libi-dashed"
                onClick={() => setIsAddingLink(true)}
                style={{
                  marginTop: 16,
                  width: '100%',
                  height: 54,
                  borderRadius: 27,
                  border: '1.5px dashed #AEAEB8',
                  background: 'rgba(255,255,255,.55)',
                  color: '#0A55C4',
                  fontSize: 16,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  cursor: 'pointer',
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                Add a link
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB: NOTES */}
      {activeTab === 'notes' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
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

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  borderTop: '1px solid #ECECF0',
                  background: '#F8F8FA',
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  onClick={insertTimestamp}
                  style={{
                    height: 40,
                    padding: '0 14px',
                    borderRadius: 20,
                    border: 0,
                    background: '#E4EDFC',
                    color: '#0A55C4',
                    fontSize: 14,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: 'pointer',
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="13" r="8" />
                    <path d="M12 9v4l2.5 2M9 2h6" />
                  </svg>
                  Add timestamp
                </button>

                <button
                  type="button"
                  aria-label="Checklist"
                  onClick={insertChecklist}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    border: 0,
                    background: 'transparent',
                    color: '#3A3A3C',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M8 12.5l3 3 5-6" />
                  </svg>
                </button>

                <button
                  type="button"
                  aria-label="Bullet list"
                  onClick={insertBullet}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    border: 0,
                    background: 'transparent',
                    color: '#3A3A3C',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
