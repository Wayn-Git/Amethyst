import React, { useState, useEffect, useCallback, useMemo, useId } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { api } from '../../../../api.js'
import AppButton from '../../../../components/ui/AppButton.jsx'
import { isTyping } from '../../../../keys.js'
import { getDomain, formatDuration } from '../../LibraryCard.jsx'
import { formatDisplayDate, formatRelativeDate } from '../../dateUtils.js'
import './pc-detail.css'

export function PcIcon({ name, size = 15, filled = false }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: filled ? 'currentColor' : 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }
  switch (name) {
    case 'back':
      return <svg {...common}><path d="M15 5l-7 7 7 7" /></svg>
    case 'forward':
      return <svg {...common}><path d="M9 5l7 7-7 7" /></svg>
    case 'share':
      return <svg {...common}><path d="M12 15V4M8 8l4-4 4 4M5 12v7h14v-7" /></svg>
    case 'external':
      return <svg {...common}><path d="M7 17L17 7M9 7h8v8" /></svg>
    case 'more':
      return (
        <svg {...common}>
          <circle cx="5" cy="12" r="1.3" />
          <circle cx="12" cy="12" r="1.3" />
          <circle cx="19" cy="12" r="1.3" />
        </svg>
      )
    case 'play':
      return <svg {...common} fill="#fff" strokeWidth={1.8}><path d="M8 5l11 7-11 7z" /></svg>
    case 'pause':
      return <svg {...common} fill="#fff" strokeWidth={1.8}><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
    case 'spark':
      return (
        <svg {...common}>
          <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
          <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" />
        </svg>
      )
    case 'refresh':
      return <svg {...common}><path d="M20 11a8 8 0 00-14-4L4 9M4 4v5h5" /></svg>
    case 'skipBack':
      return <svg {...common}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
    case 'skipForward':
      return <svg {...common}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
    case 'check':
      return <svg {...common}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    case 'copy':
      return (
        <svg {...common}>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
        </svg>
      )
    case 'plus':
      return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>
    case 'link':
      return <svg {...common}><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" /></svg>
    case 'folder':
      return <svg {...common}><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" /></svg>
    case 'heart':
      return <svg {...common}><path d="M12 20s-7-4.4-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.6-7 10-7 10z" /></svg>
    case 'trash':
      return <svg {...common}><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></svg>
    case 'clock':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    case 'bell':
      return <svg {...common}><path d="M6 16V11a6 6 0 0112 0v5l2 2H4z" /><path d="M10 21h4" /></svg>
    case 'star':
      return <svg {...common}><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
    case 'file':
      return <svg {...common} strokeWidth={1.5}><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5" /></svg>
    case 'book':
      return <svg {...common} strokeWidth={1.3}><path d="M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z" /><path d="M5 17a3 3 0 013-3h11" /></svg>
    case 'film':
      return <svg {...common} strokeWidth={1.3}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>
    case 'game':
      return <svg {...common} strokeWidth={1.5}><rect x="3" y="7" width="18" height="11" rx="5" /><path d="M8 10v5M5.5 12.5h5M16 11h.01M18 14h.01" /></svg>
    case 'mic':
      return <svg {...common} strokeWidth={1.5}><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v3" /></svg>
    default:
      return null
  }
}

export function safeJsonParse(val, fallback = null) {
  if (val == null) return fallback
  if (typeof val !== 'string') return val
  try {
    return JSON.parse(val)
  } catch {
    return fallback
  }
}

export function normalizeArray(val) {
  if (Array.isArray(val)) return val
  const parsed = safeJsonParse(val, [])
  return Array.isArray(parsed) ? parsed : []
}

export function normalizeEntity(item) {
  const ent = safeJsonParse(item?.entity, {})
  return ent && typeof ent === 'object' ? ent : {}
}

export function normalizeExtraData(item) {
  const ex = safeJsonParse(item?.extra_data, {})
  return ex && typeof ex === 'object' ? ex : {}
}

export function stripInlineMetadataFields(raw) {
  if (!raw || typeof raw !== 'string') return ''
  return raw
    .replace(/\*\*(?:URL|Source|Author|Date|Processed|Tags|Category):\*\*\s*(?:https?:\/\/\S+|[^\n*]+?)(?=\s+\*\*[A-Za-z]+:\*\*|\s*\n|$)/gi, '')
    .replace(/^(?:URL|Source|Author|Date|Processed):\s*[^\n]+$/gim, '')
    .replace(/[^\S\r\n]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function cleanProseText(raw) {
  if (!raw || typeof raw !== 'string') return ''
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n\n')
    .replace(/<(?:p|div|li|ul|ol|h[1-6]|strong|em|b|i)[^>]*>/gi, '')
    .replace(/<\/(?:strong|em|b|i|ul|ol|span|a)>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    // Restore newlines when markdown headings or numbered/checkbox list items were flattened onto one line
    .replace(/[ \t]+(#{2,4}[ \t]+)/g, '\n\n$1')
    .replace(/[ \t]+(\d+\.[ \t]+(?:\[[ xX]\][ \t]+)?(?:\*\*|[A-Za-z]))/g, '\n$1')
    .replace(/[ \t]+(Key Takeaways[ \t]*:)/gi, '\n\n$1')
    .replace(/\s+-\s+(?=\*\*|[A-Z0-9])/g, '\n- ')
    .replace(/([a-z0-9][.?!])([A-Z][a-z]{2,})/g, '$1\n\n$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function extractMarkdownUrl(item) {
  if (item?.url && /^https?:\/\//i.test(String(item.url).trim())) {
    return String(item.url).trim()
  }
  const blob = [item?.summary, item?.content, item?.text, item?.notes].filter(Boolean).join('\n')
  const m = blob.match(/(?:\*\*(?:URL|Source):\*\*|^(?:URL|Source):)\s*(https?:\/\/[^\s)>\]"']+)/im)
  return m ? m[1].trim() : ''
}

export function extractMarkdownSection(item, headings = []) {
  const content = String(item?.content || item?.text || '')
  if (!content) return ''
  const pattern = headings.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(`^#{1,3}\\s*(?:${pattern})\\s*\\n([\\s\\S]*?)(?=\\n#{1,3}\\s|\\n---|\\Z)`, 'im')
  const m = content.match(re)
  return m ? m[1].trim() : ''
}

export function parseSummaryParts(item) {
  const extra = normalizeExtraData(item)
  const cleanSummaryText = (txt) =>
    cleanProseText(stripInlineMetadataFields(String(txt || '')))
      .replace(/^#{1,4}\s*(?:Executive Overview|Quick Summary|Summary|Overview|Comprehensive Analysis)\s*:?\s*/gim, '')
      .replace(/^\*\*(?:Executive Overview|Quick Summary|Summary)\*\*\s*:?\s*/gim, '')
      .trim()

  let rawSummary = cleanSummaryText(item?.summary || '')
  if (!rawSummary || /^https?:\/\/\S+$/i.test(rawSummary)) {
    const mdSummary = extractMarkdownSection(item, ['Summary', 'Executive Overview', 'Overview'])
    if (mdSummary) {
      rawSummary = cleanSummaryText(mdSummary)
    }
  }
  const stepLines = (
    extra?.overview_block?.type === 'steps' &&
    Array.isArray(extra?.overview_block?.steps) &&
    extra.overview_block.steps.length > 0
  )
    ? extra.overview_block.steps.map((st, idx) => {
        const instr = String(st?.instruction || st || '').trim()
        return st?.step ? `${st.step}. ${instr}` : `${idx + 1}. ${instr}`
      }).filter(Boolean)
    : []

  const explicitTakeaways = stepLines.length > 0
    ? stepLines
    : normalizeArray(item?.takeaways).length
      ? normalizeArray(item?.takeaways)
      : normalizeArray(item?.key_points).length
        ? normalizeArray(item?.key_points)
        : normalizeArray(extra?.overview_block?.takeaways).length
          ? normalizeArray(extra?.overview_block?.takeaways)
          : normalizeArray(extra?.takeaways).length
            ? normalizeArray(extra?.takeaways)
            : normalizeArray(extra?.key_points)

  const stripTakeawaysBlock = (txt) => {
    let cleaned = txt.replace(/\n*(?:#{1,4}\s*)?Key Takeaways\s*:?[\s\S]*$/i, '').trim()
    if (extra?.overview_block?.type === 'entity_checklist') {
      cleaned = cleaned.replace(/\n*(?:#{2,4}\s+[^\n]+\n+)?(?:\d+\.\s+\[[ xX]\]\s+[^\n]+\n*)+/g, '\n\n').trim()
    }
    return cleaned
  }

  if (explicitTakeaways.length > 0) {
    return {
      overview: stripTakeawaysBlock(rawSummary),
      takeaways: explicitTakeaways.map((t) => (typeof t === 'string' ? t : t?.text || t?.title || '')).filter(Boolean),
    }
  }

  const lines = rawSummary.split('\n').map((l) => l.trim()).filter(Boolean)
  const bullets = []
  const paras = []
  let inTakeaways = false
  for (const line of lines) {
    if (/^(?:#{1,4}\s*)?Key Takeaways\s*:?$/i.test(line)) {
      inTakeaways = true
      continue
    }
    if (inTakeaways) {
      if (/^(?:[-*•]|\d+\.)\s+/.test(line)) {
        bullets.push(line.replace(/^(?:[-*•]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, '').trim())
      } else {
        bullets.push(line)
      }
      continue
    }
    if (/^[-*•]\s+/.test(line)) {
      bullets.push(line.replace(/^[-*•]\s+(?:\[[ xX]\]\s+)?/, '').trim())
    } else if (/^\d+\.\s+/.test(line)) {
      bullets.push(line.replace(/^\d+\.\s+(?:\[[ xX]\]\s+)?/, '').trim())
    } else {
      paras.push(line)
    }
  }
  return {
    overview: paras.join('\n\n').trim(),
    takeaways: bullets,
  }
}

function renderInlineMarkdown(text) {
  const parts = []
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let lastIndex = 0
  let match
  let k = 0
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index))
    }
    const tok = match[0]
    if (tok.startsWith('**') && tok.endsWith('**')) {
      parts.push(<strong key={`b-${k++}`}>{tok.slice(2, -2)}</strong>)
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      parts.push(<code key={`c-${k++}`}>{tok.slice(1, -1)}</code>)
    }
    lastIndex = tokenRe.lastIndex
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex))
  }
  return parts.length > 0 ? parts : text
}

export function PcFormattedProse({ text, className = '', style = {} }) {
  const cleaned = useMemo(() => cleanProseText(text || ''), [text])
  if (!cleaned) return null

  const blocks = []
  const lines = cleaned.split('\n')
  let listBuf = null
  let listOrdered = false

  const flushList = () => {
    if (listBuf && listBuf.length > 0) {
      blocks.push({ type: listOrdered ? 'ol' : 'ul', items: listBuf })
      listBuf = null
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushList()
      continue
    }
    const hMatch = line.match(/^#{1,4}\s+(.+)$/)
    if (hMatch) {
      flushList()
      blocks.push({ type: 'heading', text: hMatch[1].trim() })
      continue
    }
    const olMatch = line.match(/^\d+\.\s+(?:\[[ xX]\]\s+)?(.+)$/)
    if (olMatch) {
      if (!listBuf || !listOrdered) {
        flushList()
        listBuf = []
        listOrdered = true
      }
      listBuf.push(olMatch[1].trim())
      continue
    }
    const ulMatch = line.match(/^[-*•]\s+(?:\[[ xX]\]\s+)?(.+)$/)
    if (ulMatch) {
      if (!listBuf || listOrdered) {
        flushList()
        listBuf = []
        listOrdered = false
      }
      listBuf.push(ulMatch[1].trim())
      continue
    }
    flushList()
    blocks.push({ type: 'p', text: line })
  }
  flushList()

  return (
    <div className={`pc-prose ${className}`} style={style}>
      {blocks.map((blk, idx) => {
        if (blk.type === 'heading') {
          return <h3 key={idx} className="pc-prose-heading">{renderInlineMarkdown(blk.text)}</h3>
        }
        if (blk.type === 'ol') {
          return (
            <ol key={idx} className="pc-prose-list">
              {blk.items.map((it, i) => <li key={i}>{renderInlineMarkdown(it)}</li>)}
            </ol>
          )
        }
        if (blk.type === 'ul') {
          return (
            <ul key={idx} className="pc-prose-list">
              {blk.items.map((it, i) => <li key={i}>{renderInlineMarkdown(it)}</li>)}
            </ul>
          )
        }
        return <p key={idx}>{renderInlineMarkdown(blk.text)}</p>
      })}
    </div>
  )
}

export function isGenericFaviconUrl(url) {
  const low = String(url || '').toLowerCase()
  if (!low) return false
  return (
    low.includes('google.com/s2/favicons') ||
    low.includes('favicon.ico') ||
    low.includes('/favicons/') ||
    low.includes('static.licdn.com/aero-v1/sc/h/') ||
    low.includes('static.licdn.com/scds/') ||
    low.includes('apple-touch-icon')
  )
}

export function PcCopyButton({ text, label = 'Copy', toast = null }) {
  const [copied, setCopied] = useState(false)
  if (!text || !String(text).trim()) return null

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(String(text).trim())
      setCopied(true)
      toast?.('Copied to clipboard', 'ok')
      setTimeout(() => setCopied(false), 1600)
    } catch {
      toast?.('Could not copy text', 'bad')
    }
  }

  return (
    <button
      type="button"
      className="pc-btn g"
      style={{ height: 28, padding: '0 9px', fontSize: 12, gap: 5 }}
      onClick={handleCopy}
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied' : label}
    >
      <PcIcon name={copied ? 'check' : 'copy'} size={12.5} />
      <span>{copied ? 'Copied' : label}</span>
    </button>
  )
}

export function extractMediaSlides(item) {
  const extra = normalizeExtraData(item)
  const resources = normalizeArray(item?.resources)
  const raw = []
  const seenKeys = new Set()
  const isCdnUrl = (u) => /scontent|fbcdn|cdninstagram|instagram\.com/i.test(String(u || ''))

  const pushEntry = (primaryUrl, fallbackUrl = null) => {
    const clean = String(primaryUrl || '').trim()
    const cleanFallback = fallbackUrl ? String(fallbackUrl).trim() : null
    if (!clean || isGenericFaviconUrl(clean)) return
    if (/\.(mp4|mov|webm|mkv)(\?|$)/i.test(clean)) return
    if (seenKeys.has(clean)) return
    seenKeys.add(clean)
    raw.push(cleanFallback && cleanFallback !== clean ? { url: clean, fallbackUrl: cleanFallback } : clean)
  }

  let slideIdx = 0
  for (const r of resources) {
    if (!r || !['slide', 'image', 'photo'].includes(String(r.type || '').toLowerCase())) continue
    const orig = String(r.url || r.remote_url || '').trim()
    if (!orig) continue
    const idx = r.index !== undefined ? r.index : slideIdx
    if (!item?.synthetic && item?.id && api.slideUrl && ((orig.startsWith('http') && !orig.includes('/api/library/')) || orig.startsWith('/api/library/'))) {
      const apiSlide = api.slideUrl(item.id, idx)
      if (orig.startsWith('/api/library/')) {
        pushEntry(apiSlide, r.remote_url || null)
      } else if (isCdnUrl(orig)) {
        pushEntry(apiSlide, orig)
      } else {
        pushEntry(orig, apiSlide)
      }
    } else {
      pushEntry(orig, r.remote_url || null)
    }
    slideIdx += 1
  }

  const pushArraySlides = (arr) => {
    if (!Array.isArray(arr)) return
    arr.forEach((u, idx) => {
      const orig = typeof u === 'string' ? u.trim() : (u?.url || u?.remote_url || '').trim()
      if (!orig) return
      if (!item?.synthetic && item?.id && api.slideUrl && isCdnUrl(orig)) {
        pushEntry(api.slideUrl(item.id, idx), orig)
      } else {
        pushEntry(orig, u?.remote_url || null)
      }
    })
  }

  pushArraySlides(extra?.slide_urls)
  pushArraySlides(extra?.slides)
  pushArraySlides(item?.slide_urls)
  return raw
}

export function buildMentionedEntities(item) {
  const extra = normalizeExtraData(item)
  const resources = normalizeArray(item?.resources)
  const checklistItems = normalizeArray(extra?.overview_block?.items)
  const explicit = normalizeArray(item?.mentioned).length
    ? normalizeArray(item?.mentioned)
    : normalizeArray(item?.entities).length
      ? normalizeArray(item?.entities)
      : normalizeArray(extra?.mentioned)

  const normKey = (s) => String(s || '').trim().toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9]+/g, ' ').trim()
  const stemOf = (title, url) => {
    const t = String(title || '').trim()
    if (t && !/\s/.test(t) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t)) {
      return t.toLowerCase().replace(/^www\./, '').split('.')[0]
    }
    try {
      const h = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
      if (h && !h.includes('google.com')) return h.split('.')[0]
    } catch {}
    return normKey(t)
  }
  const parentTitleKey = normKey(item?.title || '')

  const list = []
  const seen = new Set()
  const addEnt = (raw) => {
    const title = String(raw?.title || raw?.name || '').trim()
    if (!title) return
    const rawKind = String(raw?.kind || raw?.type || 'item').trim()
    const lowKind = rawKind.toLowerCase()
    if (['person', 'author', 'creator'].includes(lowKind)) return
    const rawUrl = String(raw?.url || '').trim()
    const isGoogleStub = /^https?:\/\/(?:www\.)?google\.com\/search\?/i.test(rawUrl)
    const rawSub = String(raw?.subtitle || raw?.meta || raw?.detail || raw?.description || raw?.note || '').trim()
    if (isGoogleStub && (!rawSub || /^search for\b/i.test(rawSub))) return

    const key = normKey(title)
    if (parentTitleKey && key === parentTitleKey) return
    const stem = stemOf(title, isGoogleStub ? '' : rawUrl)
    if (seen.has(key) || (stem && seen.has(`stem:${stem}`))) return
    seen.add(key)
    if (stem) seen.add(`stem:${stem}`)

    const cleanUrl = isGoogleStub ? '' : rawUrl
    const poster =
      raw?.poster ||
      raw?.cover ||
      raw?.thumbnail_url ||
      raw?.entity_data?.poster ||
      raw?.entity_data?.cover ||
      ''
    const kind = rawKind
    const cleanSub = (/^search for\b/i.test(rawSub) || /^https?:\/\//i.test(rawSub)) ? '' : rawSub
    list.push({
      id: raw?.id || key,
      title,
      kind,
      subtitle: [kind, raw?.studio || raw?.author || cleanSub].filter(Boolean).join(' · '),
      note: raw?.note || cleanSub || '',
      url: cleanUrl,
      poster: isGenericFaviconUrl(poster) ? '' : poster,
      entity_data: raw?.entity_data || {},
      saved_item_id: raw?.saved_item_id || null,
      saved: Boolean(raw?.saved || raw?.saved_item_id),
      checked: Boolean(raw?.checked),
    })
  }

  explicit.forEach(addEnt)
  if (list.length === 0 && checklistItems.length > 0) checklistItems.forEach(addEnt)

  const entityKinds = new Set(['game', 'movie', 'show', 'book', 'product', 'place', 'recipe', 'podcast', 'tool', 'app', 'software', 'library', 'framework', 'website', 'repo'])
  resources
    .filter((r) => r && entityKinds.has(String(r.type || '').toLowerCase()))
    .forEach(addEnt)

  return list
}

export function PcLinkFavicon({ url, title = '', type = 'link', size = 20 }) {
  const [failed, setFailed] = useState(false)
  const host = useMemo(() => getDomain(url), [url])
  const faviconUrl = useMemo(
    () => (host && !host.includes('localhost') && !host.includes('127.0.0.1')
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
      : null),
    [host]
  )
  useEffect(() => { setFailed(false) }, [faviconUrl])

  if (faviconUrl && !failed) {
    return (
      <img
        src={faviconUrl}
        alt={host || title || 'Site icon'}
        width={size}
        height={size}
        loading="lazy"
        onError={() => setFailed(true)}
      />
    )
  }
  const lowType = String(type || '').toLowerCase()
  const fallbackIcon = lowType === 'video' ? 'play' : lowType === 'book' ? 'book' : lowType === 'game' ? 'game' : 'link'
  return <PcIcon name={fallbackIcon} size={Math.max(13, size - 6)} />
}

export function PcMediaCarousel({ slides = [], title = '', fallbackThumb = null }) {
  const [index, setIndex] = useState(0)
  const [direction, setDirection] = useState(1)
  const [failedUrls, setFailedUrls] = useState(() => new Set())
  const shouldReduce = useReducedMotion()

  const normalizedSlides = useMemo(
    () =>
      (slides || [])
        .map((s) => (typeof s === 'string' ? { url: s, fallbackUrl: null } : s))
        .filter((s) => s && s.url),
    [slides]
  )

  const validSlides = useMemo(() => {
    const alive = normalizedSlides
      .map((s) => {
        if (!failedUrls.has(s.url)) return s.url
        if (s.fallbackUrl && !failedUrls.has(s.fallbackUrl)) return s.fallbackUrl
        return null
      })
      .filter(Boolean)
    if (alive.length > 0) return alive
    if (fallbackThumb && !failedUrls.has(fallbackThumb)) return [fallbackThumb]
    return []
  }, [normalizedSlides, failedUrls, fallbackThumb])

  useEffect(() => {
    setIndex(0)
    setFailedUrls(new Set())
  }, [slides?.length, fallbackThumb])

  if (validSlides.length === 0) return null
  const safeIdx = ((index % validSlides.length) + validSlides.length) % validSlides.length
  const current = validSlides[safeIdx]

  const go = (delta) => {
    setDirection(delta >= 0 ? 1 : -1)
    setIndex((prev) => (prev + delta + validSlides.length) % validSlides.length)
  }

  return (
    <div
      className="pc-carousel"
      tabIndex={0}
      role="region"
      aria-roledescription="carousel"
      aria-label={title ? `${title} gallery` : 'Media gallery'}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); go(1) }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1) }
      }}
    >
      <img src={current} alt="" aria-hidden="true" className="pc-media-portrait-bg" />
      <div className="pc-carousel-track">
        <AnimatePresence initial={false} mode="popLayout" custom={direction}>
          <motion.img
            key={current}
            src={current}
            alt={title ? `${title} slide ${safeIdx + 1}` : `Slide ${safeIdx + 1}`}
            className="pc-media-portrait-fg"
            custom={direction}
            initial={shouldReduce ? { opacity: 0 } : { opacity: 0, x: direction > 0 ? 28 : -28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={shouldReduce ? { opacity: 0 } : { opacity: 0, x: direction > 0 ? -28 : 28 }}
            transition={{ duration: shouldReduce ? 0.1 : 0.22, ease: [0.16, 1, 0.3, 1] }}
            draggable={false}
            onError={() => {
              setFailedUrls((prev) => {
                const next = new Set(prev)
                next.add(current)
                return next
              })
            }}
          />
        </AnimatePresence>
      </div>

      {validSlides.length > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous slide"
            className="pc-glass-dark pc-carousel-nav prev"
            onClick={() => go(-1)}
          >
            <PcIcon name="back" size={16} />
          </button>
          <button
            type="button"
            aria-label="Next slide"
            className="pc-glass-dark pc-carousel-nav next"
            onClick={() => go(1)}
          >
            <PcIcon name="forward" size={16} />
          </button>
          <div className="pc-glass-dark pc-mono pc-carousel-count">
            {safeIdx + 1} / {validSlides.length}
          </div>
          <div className="pc-glass-dark pc-carousel-dots" role="tablist" aria-label="Slide pagination">
            {validSlides.map((s, i) => (
              <button
                key={`${s}-${i}`}
                type="button"
                role="tab"
                aria-selected={i === safeIdx}
                aria-label={`Slide ${i + 1}`}
                className={`pc-carousel-dot ${i === safeIdx ? 'active' : ''}`}
                onClick={() => {
                  setDirection(i >= safeIdx ? 1 : -1)
                  setIndex(i)
                }}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

export function PcItemMedia({
  item,
  fallbackIcon = 'file',
  fallback = null,
  className = '',
  style = {},
  fullRes = true,
  autoContainPortrait = false,
  autoContainNonWide = false,
  enableCarousel = true,
  onMediaStatus = null,
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const [isTinyIcon, setIsTinyIcon] = useState(false)
  const [isContained, setIsContained] = useState(false)
  const carouselSlides = useMemo(
    () => (enableCarousel && !item?.synthetic ? extractMediaSlides(item) : []),
    [enableCarousel, item]
  )
  const thumbUrl = useMemo(() => {
    const entity = normalizeEntity(item)
    const extra = normalizeExtraData(item)
    const entityImage = entity?.poster || entity?.cover || extra?.poster || extra?.cover || ''
    const rawThumb = item?.thumbnail_url || item?.thumbnailUrl || ''
    if (item?.synthetic) return entityImage || (rawThumb && !rawThumb.includes('/api/library/') ? rawThumb : null)
    if (rawThumb && !rawThumb.includes('/api/library/') && !isGenericFaviconUrl(rawThumb)) return rawThumb
    if (!item?.synthetic && item?.id && api.thumbnailUrl && (rawThumb || item?.has_thumbnail || item?.thumbnail_path)) {
      return api.thumbnailUrl(item.id, { full: fullRes })
    }
    if (entityImage && !isGenericFaviconUrl(entityImage)) return entityImage
    if (rawThumb && !rawThumb.includes('/api/library/')) return rawThumb
    if (!item?.synthetic && item?.id && api.thumbnailUrl) return api.thumbnailUrl(item.id, { full: fullRes })
    return null
  }, [item, fullRes])

  const urlIsTinyFavicon = useMemo(() => isGenericFaviconUrl(thumbUrl), [thumbUrl])

  useEffect(() => {
    setImgFailed(false)
    setIsTinyIcon(urlIsTinyFavicon)
    setIsContained(false)
    if (!thumbUrl) {
      onMediaStatus?.({ hasRealCover: false, isTinyIcon: false, isPortrait: false })
    } else if (urlIsTinyFavicon) {
      onMediaStatus?.({ hasRealCover: false, isTinyIcon: true, isPortrait: false })
    }
  }, [thumbUrl, urlIsTinyFavicon])

  if (carouselSlides.length > 1) {
    return (
      <PcMediaCarousel
        slides={carouselSlides}
        title={item?.title}
        fallbackThumb={thumbUrl}
      />
    )
  }

  if (thumbUrl && !imgFailed) {
    if ((autoContainPortrait || autoContainNonWide) && isContained && !isTinyIcon) {
      return (
        <div className="pc-media-portrait-wrap">
          <img src={thumbUrl} alt="" aria-hidden="true" className="pc-media-portrait-bg" />
          <img
            src={thumbUrl}
            alt={item?.title || ''}
            className={`pc-media-portrait-fg ${className}`}
            style={style}
            onError={() => {
              setImgFailed(true)
              onMediaStatus?.({ hasRealCover: false, isTinyIcon: false, isPortrait: false })
            }}
          />
        </div>
      )
    }

    return (
      <img
        src={thumbUrl}
        alt={item?.title || ''}
        className={className}
        style={
          isTinyIcon
            ? { width: 56, height: 56, borderRadius: 12, objectFit: 'contain', boxShadow: '0 4px 16px rgba(0,0,0,0.14)', ...style }
            : { width: '100%', height: '100%', objectFit: 'cover', ...style }
        }
        onLoad={(e) => {
          const w = e.currentTarget.naturalWidth
          const h = e.currentTarget.naturalHeight
          if (w > 0 && h > 0 && (w <= 8 || h <= 8)) {
            setImgFailed(true)
            onMediaStatus?.({ hasRealCover: false, isTinyIcon: false, isPortrait: false })
            return
          }
          const portrait = w > 0 && h > w * 1.02
          const nonWide = w > 0 && h > 0 && w < h * 1.45
          if (urlIsTinyFavicon || (w > 0 && h > 0 && w <= 128 && h <= 128)) {
            setIsTinyIcon(true)
            onMediaStatus?.({ hasRealCover: false, isTinyIcon: true, isPortrait: portrait })
          } else {
            if ((autoContainPortrait && portrait) || (autoContainNonWide && nonWide)) {
              setIsContained(true)
            }
            onMediaStatus?.({ hasRealCover: true, isTinyIcon: false, isPortrait: portrait })
          }
        }}
        onError={() => {
          setImgFailed(true)
          onMediaStatus?.({ hasRealCover: false, isTinyIcon: false, isPortrait: false })
        }}
      />
    )
  }

  return fallback || <PcIcon name={fallbackIcon} size={48} />
}

export function usePcDetailItem(initialItem, { onUpdate, onDelete, onClose, onSyntheticPatch, toast } = {}) {
  const [item, setItem] = useState(initialItem)
  const [harvestedLinks, setHarvestedLinks] = useState([])
  const [lists, setLists] = useState([])
  const [enriching, setEnriching] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setItem(initialItem)
  }, [
    initialItem?.id,
    initialItem?.checklistItemId,
    initialItem?.synthetic,
    initialItem?.checked,
    initialItem?.saved_item_id,
    initialItem?.updated_at,
    initialItem?.extra_data,
    initialItem?.overview_block,
  ])

  const fetchDetail = useCallback(async () => {
    if (!initialItem?.id || initialItem?.synthetic) return
    try {
      const fresh = await api.libraryItem(initialItem.id)
      if (fresh && fresh.id) {
        setItem(fresh)
        onUpdate?.(fresh)
      }
    } catch {}
  }, [initialItem?.id, initialItem?.synthetic, onUpdate])

  const fetchLinksAndLists = useCallback(async () => {
    if (!initialItem?.id || initialItem?.synthetic) return
    try {
      const [linksRes, listsRes] = await Promise.all([
        api.getLibraryLinks?.({ item_id: initialItem.id }).catch(() => null),
        api.getLibraryLists?.().catch(() => null),
      ])
      if (linksRes?.links) setHarvestedLinks(linksRes.links)
      else if (Array.isArray(linksRes)) setHarvestedLinks(linksRes)
      if (listsRes?.lists) setLists(listsRes.lists)
      else if (Array.isArray(listsRes)) setLists(listsRes)
    } catch {}
  }, [initialItem?.id, initialItem?.synthetic])

  useEffect(() => {
    fetchDetail()
    fetchLinksAndLists()
  }, [fetchDetail, fetchLinksAndLists])

  const isProcessing = Boolean(
    item?.isProcessing || ['received', 'processing', 'enriching'].includes(String(item?.status || '').toLowerCase())
  )

  useEffect(() => {
    if (!isProcessing || !item?.id || item?.synthetic) return
    const timer = setInterval(fetchDetail, 2500)
    return () => clearInterval(timer)
  }, [isProcessing, item?.id, item?.synthetic, fetchDetail])

  const patchItem = useCallback(async (patch, successMsg) => {
    if (item?.synthetic) {
      setSaving(true)
      try {
        const res = onSyntheticPatch
          ? await onSyntheticPatch(item, patch)
          : { ...item, ...patch }
        const next = res && typeof res === 'object' ? { ...item, ...res } : { ...item, ...patch }
        setItem(next)
        if (successMsg && !onSyntheticPatch) toast?.(successMsg, 'ok')
        return next
      } catch (err) {
        toast?.(err?.message || 'Failed to save changes', 'bad')
        return null
      } finally {
        setSaving(false)
      }
    }
    if (!item?.id) return null
    setSaving(true)
    try {
      const res = await api.updateLibraryItem(item.id, patch)
      const next = res && res.id ? res : { ...item, ...patch }
      setItem(next)
      onUpdate?.(next)
      if (successMsg) toast?.(successMsg, 'ok')
      return next
    } catch (err) {
      toast?.(err?.message || 'Failed to save changes', 'bad')
      return null
    } finally {
      setSaving(false)
    }
  }, [item, onUpdate, onSyntheticPatch, toast])

  const handleEnrich = useCallback(async () => {
    if (!item?.id || enriching) return
    setEnriching(true)
    try {
      const res = await api.enrichLibraryItem(item.id, { force: true })
      if (res && res.id) {
        setItem(res)
        onUpdate?.(res)
      }
      await fetchDetail()
      toast?.('Re-enriched item', 'ok')
    } catch (err) {
      toast?.(err?.message || 'Enrichment failed', 'bad')
    } finally {
      setEnriching(false)
    }
  }, [item?.id, enriching, onUpdate, fetchDetail, toast])

  const handleToggleFavorite = useCallback(async () => {
    const isFav = Number(item?.rating || 0) >= 5
    await patchItem({ rating: isFav ? 0 : 5 }, isFav ? 'Removed from favorites' : 'Added to favorites')
  }, [item?.rating, patchItem])

  const handleDelete = useCallback(async () => {
    if (!item?.id) return
    try {
      await onDelete?.(item.id)
      onClose?.()
    } catch (err) {
      toast?.(err?.message || 'Failed to delete item', 'bad')
    }
  }, [item?.id, onDelete, onClose, toast])

  const handleShare = useCallback(async () => {
    const shareText = item?.url || item?.title || ''
    try {
      if (navigator.clipboard && shareText) {
        await navigator.clipboard.writeText(shareText)
        toast?.('Link copied to clipboard', 'ok')
      }
    } catch {
      toast?.('Could not copy link', 'bad')
    }
  }, [item?.url, item?.title, toast])

  const handleOpenOriginal = useCallback(() => {
    if (!item?.url) return
    window.open(item.url, '_blank', 'noopener,noreferrer')
  }, [item?.url])

  const handleToggleCollection = useCallback(async (listId, isMember) => {
    if (!item?.id || !listId) return
    try {
      if (isMember) {
        await api.removeLibraryListMember(listId, { itemId: item.id })
      } else {
        await api.addLibraryListMember(listId, { item_id: item.id })
      }
      await fetchDetail()
      toast?.(isMember ? 'Removed from collection' : 'Added to collection', 'ok')
    } catch (err) {
      toast?.(err?.message || 'Could not update collection', 'bad')
    }
  }, [item?.id, fetchDetail, toast])

  return {
    item,
    setItem,
    harvestedLinks,
    lists,
    enriching,
    saving,
    isProcessing,
    patchItem,
    handleEnrich,
    handleToggleFavorite,
    handleDelete,
    handleShare,
    handleOpenOriginal,
    handleToggleCollection,
    refresh: fetchDetail,
  }
}

export function PcDetailShell({
  kindLabel,
  item,
  backLabel = null,
  onBack,
  onShare,
  onOpenOriginal,
  sidebar,
  children,
}) {
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return
      if (moreOpen) {
        setMoreOpen(false)
        return
      }
      if (!isTyping(e)) onBack?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [moreOpen, onBack])

  return (
    <div className="pc-detail-root">
      <div className="pc-detail-inner">
        <div className="pc-sub-header" data-sub="1">
          <AppButton
            variant="plain"
            aria-label={backLabel || 'Back'}
            title={backLabel || 'Back'}
            className={backLabel ? 'pc-btn s' : 'pc-btn s pc-btn-back'}
            style={backLabel ? { height: 32, padding: '0 12px', maxWidth: 260 } : undefined}
            onClick={onBack}
          >
            <PcIcon name="back" size={15} />
            {backLabel && <span className="pc-clamp1" style={{ minWidth: 0 }}>{backLabel}</span>}
          </AppButton>
          <span className="pc-breadcrumb">Library / {item?.synthetic ? `Roundup › ${kindLabel}` : kindLabel} /</span>
          <span className="pc-spacer" />
          <AppButton variant="plain" className="pc-btn s" onClick={onShare}>
            <PcIcon name="share" size={15} />
            <span>Share</span>
          </AppButton>
          {item?.url && (
            <AppButton variant="plain" className="pc-btn s" onClick={onOpenOriginal}>
              <PcIcon name="external" size={15} />
              <span>{kindLabel === 'Article' ? 'Read original' : 'Open original'}</span>
            </AppButton>
          )}
          <div style={{ position: 'relative' }}>
            <AppButton
              variant="plain"
              aria-label="More"
              className="pc-btn s pc-btn-icon"
              onClick={() => setMoreOpen((v) => !v)}
            >
              <PcIcon name="more" size={16} />
            </AppButton>
            {moreOpen && (
              <div
                className="pc-card-compact"
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 40,
                  width: 190,
                  zIndex: 20,
                  padding: '6px 12px',
                  boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
                }}
              >
                <AppButton
                  variant="plain"
                  className="pc-action-row"
                  onClick={() => {
                    setMoreOpen(false)
                    onShare?.()
                  }}
                >
                  Copy link
                </AppButton>
                {item?.url && (
                  <AppButton
                    variant="plain"
                    className="pc-action-row"
                    onClick={() => {
                      setMoreOpen(false)
                      onOpenOriginal?.()
                    }}
                  >
                    Open in browser
                  </AppButton>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="pc-detail-grid">
          <div className="pc-main-col">{children}</div>
          <div className="pc-rail-col">{sidebar}</div>
        </div>
      </div>
    </div>
  )
}

export function PcDetailsCard({ title = 'Details', rows = [] }) {
  const validRows = rows.filter((r) => r && r.value != null && String(r.value).trim() !== '')
  if (validRows.length === 0) return null

  return (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">{title}</div>
      </div>
      {validRows.map((row) => (
        <div key={row.label} className="pc-kv-row">
          <span className="pc-kv-label">{row.label}</span>
          <span className="pc-kv-val">{row.value}</span>
        </div>
      ))}
    </div>
  )
}

export function PcCollectionsCard({ item, lists = [], onToggleCollection }) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const itemLists = useMemo(() => {
    const raw = normalizeArray(item?.lists)
    if (raw.length > 0) return raw
    return lists.filter((l) => Array.isArray(l.item_ids) && l.item_ids.includes(item?.id))
  }, [item?.lists, item?.id, lists])

  const memberIds = useMemo(() => new Set(itemLists.map((l) => l.id)), [itemLists])

  return (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">Collections</div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {itemLists.map((col) => (
          <button
            key={col.id}
            type="button"
            className="pc-col-chip"
            title="Click to remove from collection"
            onClick={() => onToggleCollection?.(col.id, true)}
          >
            <PcIcon name="folder" size={12} />
            <span>{col.name || col.title}</span>
          </button>
        ))}
        <button
          type="button"
          className="pc-col-add"
          onClick={() => setPickerOpen((v) => !v)}
        >
          <PcIcon name="plus" size={11} />
          <span>Add</span>
        </button>
      </div>
      {pickerOpen && lists.length > 0 && (
        <div className="pc-popover">
          {lists.map((l) => {
            const isMember = memberIds.has(l.id)
            return (
              <button
                key={l.id}
                type="button"
                className="pc-action-row"
                style={{ height: 30, fontSize: 12.5 }}
                onClick={() => {
                  onToggleCollection?.(l.id, isMember)
                  setPickerOpen(false)
                }}
              >
                <PcIcon name={isMember ? 'check' : 'folder'} size={13} />
                <span style={{ flex: 1 }}>{l.name || l.title}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function PcDetailSidebar({
  item,
  detailRows = [],
  lists = [],
  enriching = false,
  showCollections = true,
  onEnrich,
  onToggleFavorite,
  onDelete,
  onToggleCollection,
  onSaveSynthetic = null,
  onToggleSyntheticChecked = null,
  extraCardsBefore = null,
  extraCardsAfterCollections = null,
}) {
  const navigate = useNavigate()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const isFav = Number(item?.rating || 0) >= 5
  const isSynthetic = Boolean(item?.synthetic)
  const isSyntheticSaved = Boolean(item?.saved_item_id)
  const isSyntheticChecked = Boolean(item?.checked)

  const handleDiscuss = () => {
    const typeHint = item?.category || item?.kind || 'item'
    const prompt = `Let's discuss this saved ${typeHint}: "${item?.title || 'Untitled'}"${item?.url ? ` (${item.url})` : ''}. Use lookup_library_metadata or search_web if I ask for latest updates, release dates, ratings, or cast.`
    navigate('/chat', { state: { initialPrompt: prompt } })
  }

  return (
    <>
      {extraCardsBefore}
      {detailRows.length > 0 && <PcDetailsCard rows={detailRows} />}
      {!isSynthetic && showCollections && (
        <PcCollectionsCard item={item} lists={lists} onToggleCollection={onToggleCollection} />
      )}
      {extraCardsAfterCollections}
      {isSynthetic && (onSaveSynthetic || onToggleSyntheticChecked) && (
        <div className="pc-actions-card" style={{ display: 'grid', gap: 8, padding: 12 }}>
          {onToggleSyntheticChecked && (
            <button
              type="button"
              className={isSyntheticChecked ? 'pc-btn s' : 'pc-btn t'}
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={onToggleSyntheticChecked}
            >
              <PcIcon name="check" size={15} />
              <span>{isSyntheticChecked ? 'Checked off' : 'Check off in list'}</span>
            </button>
          )}
          {onSaveSynthetic && (
            <button
              type="button"
              className="pc-btn p"
              style={{ width: '100%', justifyContent: 'center' }}
              disabled={isSyntheticSaved}
              onClick={onSaveSynthetic}
            >
              <PcIcon name={isSyntheticSaved ? 'check' : 'plus'} size={15} />
              <span>{isSyntheticSaved ? 'Saved to Library' : 'Save to Library'}</span>
            </button>
          )}
        </div>
      )}
      <button
        type="button"
        className="pc-btn p"
        style={{ width: '100%', height: 40, fontSize: 13.5 }}
        onClick={handleDiscuss}
      >
        <PcIcon name="spark" size={15} />
        Discuss with Agent
      </button>
      {!isSynthetic && (
        <div className="pc-actions-card">
          <button
            type="button"
            className="pc-action-row"
            onClick={onEnrich}
            disabled={enriching}
          >
            <span style={{ color: 'var(--pc-mute)' }}><PcIcon name="refresh" size={15} /></span>
            <span>{enriching ? 'Enriching…' : 'Re-enrich'}</span>
          </button>
          <button
            type="button"
            className="pc-action-row"
            onClick={onToggleFavorite}
          >
            <span style={{ color: isFav ? 'var(--pc-warn)' : 'var(--pc-mute)' }}>
              <PcIcon name="heart" size={15} filled={isFav} />
            </span>
            <span>{isFav ? 'Favorited' : 'Add to favorites'}</span>
          </button>
          {!confirmDelete ? (
            <button
              type="button"
              className="pc-action-row err"
              onClick={() => setConfirmDelete(true)}
            >
              <span style={{ color: 'var(--pc-err)' }}><PcIcon name="trash" size={15} /></span>
              <span>Delete</span>
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 8, padding: '8px 0' }}>
              <button
                type="button"
                className="pc-btn d"
                style={{ flex: 1, height: 30, fontSize: 12 }}
                onClick={onDelete}
              >
                Confirm delete
              </button>
              <button
                type="button"
                className="pc-btn s"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </>
  )
}

export function PcTabs({ tabs, activeTab, onChange }) {
  const groupId = useId()
  const shouldReduce = useReducedMotion()
  return (
    <div className="pc-tabs" role="tablist">
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`pc-tab ${isActive ? 'active' : ''}`}
            onClick={() => onChange(tab.id)}
          >
            <span>{tab.label}</span>
            {tab.count != null && tab.count > 0 && <span>{tab.count}</span>}
            {isActive && (
              <motion.span
                layoutId={`pc-tab-bar-${groupId}`}
                className="pc-tab-indicator"
                transition={shouldReduce ? { duration: 0.05 } : { type: 'spring', stiffness: 460, damping: 34 }}
              />
            )}
          </button>
        )
      })}
    </div>
  )
}

export function PcTabPanel({ tabKey, children }) {
  const shouldReduce = useReducedMotion()
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={tabKey}
        initial={shouldReduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={shouldReduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
        transition={{ duration: shouldReduce ? 0.08 : 0.18, ease: [0.16, 1, 0.3, 1] }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}

export function PcSegmentedControl({ options, value, onChange, width }) {
  return (
    <div className="pc-seg" style={width ? { width } : undefined}>
      {options.map((opt) => (
        <button
          key={opt.key}
          type="button"
          className={`pc-seg-btn ${value === opt.key ? 'active' : ''}`}
          aria-pressed={value === opt.key}
          onClick={() => onChange(opt.key)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

export function PcLinksTab({ item, harvestedLinks = [], onPatchItem, toast }) {
  const [addingLink, setAddingLink] = useState(false)
  const [newUrl, setNewUrl] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [savingMap, setSavingMap] = useState({})

  const resources = useMemo(() => {
    const raw = normalizeArray(item?.resources)
    const seen = new Set()
    const merged = []
    for (const r of [...raw, ...harvestedLinks]) {
      if (!r) continue
      const url = r.url || r.href || ''
      const key = url || r.title || r.name
      if (!key || seen.has(key)) continue
      seen.add(key)
      merged.push({
        title: r.title || r.name || getDomain(url) || url,
        url,
        type: r.type || r.kind || 'Other',
        description: r.description || (url ? getDomain(url) : ''),
        saved: Boolean(r.saved_item_id || r.saved),
      })
    }
    return merged
  }, [item?.resources, harvestedLinks])

  const handleSaveResourceToLibrary = async (res, idx) => {
    if (!res.url && !res.title) return
    setSavingMap((prev) => ({ ...prev, [idx]: 'saving' }))
    try {
      await api.addLibraryItem({
        url: res.url || undefined,
        title: res.title,
        kind: res.type && res.type !== 'Other' ? String(res.type).toLowerCase() : 'article',
      })
      setSavingMap((prev) => ({ ...prev, [idx]: 'saved' }))
      toast?.(`Saved "${res.title}" to Library`, 'ok')
    } catch (err) {
      setSavingMap((prev) => ({ ...prev, [idx]: 'error' }))
      toast?.(err?.message || 'Could not save link', 'bad')
    }
  }

  const handleAddCustomLink = async (e) => {
    e.preventDefault()
    const cleanUrl = newUrl.trim()
    if (!cleanUrl) return
    const current = normalizeArray(item?.resources)
    const next = [
      ...current,
      {
        title: newTitle.trim() || getDomain(cleanUrl) || cleanUrl,
        url: cleanUrl,
        type: 'Other',
      },
    ]
    await onPatchItem?.({ resources: next }, 'Link added')
    setNewUrl('')
    setNewTitle('')
    setAddingLink(false)
  }

  return (
    <div>
      {item?.url && (
        <div className="pc-card-compact">
          <div className="pc-mono" style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--pc-mute2)' }}>
            Source link
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
            <span className="pc-link-icon">
              <PcLinkFavicon url={item.url} title={item.title} type="link" size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 600 }}>
                {item.title || item.url}
              </div>
              <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{getDomain(item.url)}</div>
            </div>
            <span className="pc-badge blue">Original</span>
            <button
              type="button"
              className="pc-btn s"
              onClick={() => window.open(item.url, '_blank', 'noopener,noreferrer')}
            >
              <PcIcon name="external" size={15} />
              Open
            </button>
          </div>
        </div>
      )}

      <div className="pc-section">
        <div className="pc-section-head">
          <h2 className="pc-section-title">Referenced resources</h2>
          <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
            {resources.length}
          </span>
        </div>

        <div className="pc-card" style={{ padding: '0 20px' }}>
          {resources.length === 0 ? (
            <div style={{ padding: '20px 0', fontSize: 13, color: 'var(--pc-mute)' }}>
              No referenced links extracted for this item.
            </div>
          ) : (
            resources.map((res, idx) => {
              const saveState = savingMap[idx] || (res.saved ? 'saved' : null)
              return (
                <div key={`${res.url || res.title}-${idx}`} className="pc-link-row">
                  <span className="pc-link-icon">
                    <PcLinkFavicon url={res.url} title={res.title} type={res.type} size={20} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="pc-clamp1" style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {res.title}
                    </div>
                    {res.description && (
                      <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                        {res.description}
                      </div>
                    )}
                  </div>
                  <span className="pc-badge" style={{ textTransform: 'capitalize' }}>
                    {res.type || 'Other'}
                  </span>
                  {saveState === 'saved' ? (
                    <span className="pc-badge ok">Saved in your Library</span>
                  ) : (
                    res.url && (
                      <button
                        type="button"
                        className="pc-btn t"
                        style={{ height: 28, padding: '0 10px' }}
                        disabled={saveState === 'saving'}
                        onClick={() => handleSaveResourceToLibrary(res, idx)}
                      >
                        <PcIcon name="plus" size={14} />
                        {saveState === 'saving' ? 'Saving…' : 'Save'}
                      </button>
                    )
                  )}
                  {res.url && (
                    <button
                      type="button"
                      aria-label="Open link"
                      className="pc-btn s pc-btn-icon"
                      style={{ height: 28, width: 28 }}
                      onClick={() => window.open(res.url, '_blank', 'noopener,noreferrer')}
                    >
                      <PcIcon name="external" size={13} />
                    </button>
                  )}
                </div>
              )
            })
          )}

          <div style={{ padding: '12px 0 14px' }}>
            {!addingLink ? (
              <button type="button" className="pc-btn t" onClick={() => setAddingLink(true)}>
                <PcIcon name="plus" size={15} />
                Add a link
              </button>
            ) : (
              <form onSubmit={handleAddCustomLink} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="url"
                  required
                  className="pc-input"
                  style={{ flex: 2, minWidth: 180 }}
                  placeholder="https://..."
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                />
                <input
                  type="text"
                  className="pc-input"
                  style={{ flex: 1, minWidth: 140 }}
                  placeholder="Label (optional)"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
                <button type="submit" className="pc-btn p" style={{ height: 32 }}>Add</button>
                <button type="button" className="pc-btn s" style={{ height: 32 }} onClick={() => setAddingLink(false)}>
                  Cancel
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function PcNotesTab({ item, onPatchItem, showTimestamp = false, currentTimestamp = '0:00' }) {
  const [noteText, setNoteText] = useState(item?.notes || '')
  const [addingTag, setAddingTag] = useState(false)
  const [newTag, setNewTag] = useState('')
  const [savingNote, setSavingNote] = useState(false)

  useEffect(() => {
    setNoteText(item?.notes || '')
  }, [item?.id, item?.notes])

  const tags = useMemo(() => normalizeArray(item?.tags).map(String).filter(Boolean), [item?.tags])

  const handleSaveNote = async () => {
    setSavingNote(true)
    await onPatchItem?.({ notes: noteText }, 'Notes saved')
    setSavingNote(false)
  }

  const handleAddTag = async (e) => {
    e.preventDefault()
    const clean = newTag.trim().replace(/^#/, '')
    if (!clean || tags.includes(clean)) {
      setAddingTag(false)
      setNewTag('')
      return
    }
    await onPatchItem?.({ tags: [...tags, clean] }, 'Tag added')
    setNewTag('')
    setAddingTag(false)
  }

  const handleRemoveTag = async (tagToRemove) => {
    await onPatchItem?.({ tags: tags.filter((t) => t !== tagToRemove) }, 'Tag removed')
  }

  const handleInsertTimestamp = () => {
    const prefix = noteText && !noteText.endsWith('\n') ? '\n' : ''
    setNoteText((prev) => `${prev}${prefix}[${currentTimestamp}] `)
  }

  return (
    <div>
      <div className="pc-card-compact">
        <div className="pc-card-head">
          <div className="pc-card-title">Tags</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {tags.map((t) => (
            <span
              key={t}
              className="pc-tag-chip pc-mono"
              title="Click to remove tag"
              style={{ cursor: 'pointer' }}
              onClick={() => handleRemoveTag(t)}
            >
              <span style={{ color: 'var(--pc-blue-ink)' }}>#</span>
              <span>{t}</span>
            </span>
          ))}
          {!addingTag ? (
            <button type="button" className="pc-tag-add pc-mono" onClick={() => setAddingTag(true)}>
              + Tag
            </button>
          ) : (
            <form onSubmit={handleAddTag} style={{ display: 'inline-flex', gap: 6 }}>
              <input
                type="text"
                autoFocus
                className="pc-input"
                style={{ height: 24, width: 120, fontSize: 12 }}
                placeholder="tag name"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
              />
              <button type="submit" className="pc-tag-add pc-mono">Add</button>
            </form>
          )}
        </div>
      </div>

      <div className="pc-section">
        <div className="pc-section-head">
          <h2 className="pc-section-title">Private notes</h2>
        </div>
        <div className="pc-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>Only you can see these</div>
            <button
              type="button"
              className="pc-btn p"
              disabled={savingNote}
              onClick={handleSaveNote}
            >
              {savingNote ? 'Saving…' : 'Save note'}
            </button>
          </div>
          <textarea
            className="pc-textarea"
            placeholder="Private note"
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
          />
          {showTimestamp && (
            <div style={{ marginTop: 12 }}>
              <button type="button" className="pc-btn s" onClick={handleInsertTimestamp}>
                <PcIcon name="clock" size={15} />
                Add timestamp
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function formatSavedDate(item) {
  const raw = item?.created_at || item?.updated_at
  if (!raw) return null
  return formatRelativeDate(raw) || formatDisplayDate(raw)
}

export function formatDurationLabel(item) {
  const extra = normalizeExtraData(item)
  const ent = normalizeEntity(item)
  const raw = item?.duration_seconds || item?.duration || extra?.duration || ent?.attributes?.duration || ent?.attributes?.runtime
  return formatDuration(raw)
}
