import React, { useState, useEffect, useCallback, useMemo, useId } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { api } from '../../../../api.js'
import AppButton from '../../../../components/ui/AppButton.jsx'
import { isTyping } from '../../../../keys.js'
import { getDomain, formatDuration } from '../../LibraryCard.jsx'
import { formatDisplayDate, formatRelativeDate } from '../../dateUtils.js'
import { RealLinkIcon, getLinkPlatform } from '../../../../mobile/linkIcons.jsx'
import {
  buildFoundItemsForPost,
  buildLibraryNotePayload,
  buildSyntheticEntityItem as buildSharedSyntheticEntityItem,
  safeHttpUrl,
} from '../../../../mobile/components/library/entityDedup.js'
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

  const lines = stripTakeawaysBlock(rawSummary).split('\n').map((l) => l.trim()).filter(Boolean)
  const bullets = []
  const paras = []
  let inTakeaways = false
  let inSteps = false
  let inProsCons = false
  for (const line of lines) {
    if (/^(?:#{1,4}\s*)?Key Takeaways\s*:?$/i.test(line)) {
      inTakeaways = true
      inSteps = false
      inProsCons = false
      continue
    }
    if (/^(?:#{1,4}\s*)?(?:Steps|Step-by-step|Build Ideas|Checklist|Breakdown)\s*:?$/i.test(line)) {
      inSteps = true
      inProsCons = false
      continue
    }
    if (/^(?:#{1,4}\s*)?Pros and Cons\s*:?$/i.test(line) || /^(?:\*\*)?(?:Pros|Cons):(?:\*\*)?$/i.test(line)) {
      inProsCons = true
      inTakeaways = false
      inSteps = false
      paras.push(line)
      continue
    }
    if (inTakeaways || inSteps) {
      if (/^(?:[-+*•]|\d+\.)\s+/.test(line)) {
        bullets.push(line.replace(/^(?:[-+*•]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, '').trim())
      } else {
        bullets.push(line)
      }
      continue
    }
    if (!inProsCons && /^[-*•]\s+/.test(line)) {
      bullets.push(line.replace(/^[-*•]\s+(?:\[[ xX]\]\s+)?/, '').trim())
    } else if (!inProsCons && /^\d+\.\s+/.test(line)) {
      bullets.push(line.replace(/^\d+\.\s+(?:\[[ xX]\]\s+)?/, '').trim())
    } else {
      paras.push(line)
    }
  }

  if (explicitTakeaways.length > 0) {
    const cleanedExplicit = explicitTakeaways.map((t) => (typeof t === 'string' ? t : t?.text || t?.title || '')).filter(Boolean)
    return {
      overview: (paras.length > 0 || bullets.length > 0) ? paras.join('\n\n').trim() : stripTakeawaysBlock(rawSummary),
      takeaways: bullets.length >= cleanedExplicit.length ? bullets : cleanedExplicit,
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

  const pushReadableParagraph = (pText) => {
    const t = String(pText || '').trim()
    if (!t) return
    if (t.length > 260) {
      const sentences = t.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g)
      if (sentences && sentences.length >= 3) {
        for (let i = 0; i < sentences.length; i += 2) {
          const chunk = sentences.slice(i, i + 2).join(' ').trim()
          if (chunk) blocks.push({ type: 'p', text: chunk })
        }
        return
      }
    }
    blocks.push({ type: 'p', text: t })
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
    const ulMatch = line.match(/^[-+*•]\s+(?:\[[ xX]\]\s+)?(.+)$/)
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
    pushReadableParagraph(line)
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

function parseStructuredPoint(raw) {
  const cleaned = cleanProseText(String(raw || '')).replace(/^\d+\.\s*/, '').trim()
  if (!cleaned) return null
  // Match "**Title (by Author):** description" or "**Title:** description" or "**Title** - description"
  const boldMatch = cleaned.match(/^\*\*(.+?)\*\*\s*(?:[-–—:]\s*|\s+)([\s\S]+)$/)
  if (boldMatch) {
    let rawTitle = boldMatch[1].replace(/[:\-–—\s]+$/, '').trim()
    let author = ''
    const byMatch = rawTitle.match(/^(.+?)\s*\(\s*by\s+([^)]+)\s*\)$/i)
    if (byMatch) {
      rawTitle = byMatch[1].trim()
      author = byMatch[2].trim()
    }
    return { title: rawTitle, author, body: boldMatch[2].trim() }
  }
  // Plain "Title: description" (short title before colon)
  const colonMatch = cleaned.match(/^([^:\n]{3,64}):\s+([\s\S]+)$/)
  if (colonMatch) {
    let rawTitle = colonMatch[1].replace(/\*\*/g, '').trim()
    let author = ''
    const byMatch = rawTitle.match(/^(.+?)\s*\(\s*by\s+([^)]+)\s*\)$/i)
    if (byMatch) {
      rawTitle = byMatch[1].trim()
      author = byMatch[2].trim()
    }
    return { title: rawTitle, author, body: colonMatch[2].trim() }
  }
  return { title: '', author: '', body: cleaned }
}

export function PcStructuredStepsList({ items = [], dense = false }) {
  const parsed = useMemo(
    () => (Array.isArray(items) ? items.map(parseStructuredPoint).filter(Boolean) : []),
    [items]
  )
  if (parsed.length === 0) return null

  const hasStructuredTitles = parsed.filter((p) => Boolean(p.title)).length >= Math.min(2, parsed.length)
  if (!hasStructuredTitles) {
    return (
      <div className="pc-card pc-takeaways-card">
        {parsed.map((pt, idx) => (
          <div key={idx} className="pc-bullet-row">
            <span className="pc-takeaway-index pc-mono">
              {String(idx + 1).padStart(2, '0')}
            </span>
            <PcFormattedProse text={pt.body} style={{ flex: 1, fontSize: 14.5, lineHeight: '1.68' }} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className={`pc-steps-grid ${dense || parsed.length >= 6 ? 'is-grid' : ''}`}>
      {parsed.map((pt, idx) => (
        <article key={idx} className="pc-step-card">
          <div className="pc-step-head">
            <span className="pc-step-num pc-mono">
              {String(idx + 1).padStart(2, '0')}
            </span>
            <div className="pc-step-title-wrap">
              {pt.title ? (
                <h4 className="pc-step-title">{pt.title}</h4>
              ) : null}
              {pt.author ? (
                <span className="pc-step-author pc-mono">by {pt.author}</span>
              ) : null}
            </div>
          </div>
          {pt.body ? (
            <p className="pc-step-body">{renderInlineMarkdown(pt.body)}</p>
          ) : null}
        </article>
      ))}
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
  const shared = buildFoundItemsForPost(item)
  if (shared.length > 0) {
    return shared.map((f) => ({
      ...f,
      kind: f.type || f.kind || 'entity',
      note: f.detail || f.entity?.synopsis || '',
      poster: isGenericFaviconUrl(f.poster) ? '' : f.poster,
      entity_data: f.entity || f.entity_data || {},
    }))
  }

  const extra = normalizeExtraData(item)
  const checklistItems = normalizeArray(extra?.overview_block?.items)
  if (checklistItems.length === 0) return []
  return buildFoundItemsForPost(
    { ...item, extra_data: { ...extra, entities: checklistItems } },
    item?.resources || []
  ).map((f) => ({
    ...f,
    kind: f.type || f.kind || 'entity',
    note: f.detail || f.entity?.synopsis || '',
    poster: isGenericFaviconUrl(f.poster) ? '' : f.poster,
    entity_data: f.entity || f.entity_data || {},
  }))
}

export function PcLinkFavicon({ url, title = '', type = 'link', explicitType = '', subtitle = '', size = 20 }) {
  return (
    <RealLinkIcon
      url={url}
      explicitType={explicitType || type}
      name={title}
      subtitle={subtitle}
      size={size}
    />
  )
}

export function PcMediaCarousel({ slides = [], title = '', fallbackThumb = null }) {
  const [index, setIndex] = useState(0)
  const [direction, setDirection] = useState(1)
  const [failedUrls, setFailedUrls] = useState(() => new Set())
  const [slideRatio, setSlideRatio] = useState(null)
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

  const updateSlideRatio = (img) => {
    const nw = img?.naturalWidth || 0
    const nh = img?.naturalHeight || 0
    if (nw > 0 && nh > 0) {
      const clamped = Math.max(0.5, Math.min(2.1, nw / nh))
      setSlideRatio(Number(clamped.toFixed(4)))
    }
  }

  const carouselStyle = useMemo(() => {
    if (!slideRatio) return undefined
    let maxWidth = '100%'
    if (slideRatio < 0.72) maxWidth = '420px'
    else if (slideRatio < 0.94) maxWidth = '540px'
    else if (slideRatio < 1.18) maxWidth = '620px'
    return {
      width: '100%',
      maxWidth,
      aspectRatio: String(slideRatio),
      height: 'auto',
      maxHeight: '72vh',
      margin: '0 auto',
    }
  }, [slideRatio])

  return (
    <div
      className={`pc-carousel ${slideRatio ? 'is-sized' : ''}`}
      style={carouselStyle}
      tabIndex={0}
      role="region"
      aria-roledescription="carousel"
      aria-label={title ? `${title} gallery` : 'Media gallery'}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); go(1) }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1) }
      }}
    >
      {!slideRatio && (
        <img src={current} alt="" aria-hidden="true" className="pc-media-portrait-bg" />
      )}
      <div className="pc-carousel-track">
        <AnimatePresence initial={false} mode="popLayout" custom={direction}>
          <motion.img
            key={current}
            src={current}
            alt={title ? `${title} slide ${safeIdx + 1}` : `Slide ${safeIdx + 1}`}
            className={`pc-media-portrait-fg ${slideRatio ? 'is-filled' : ''}`}
            custom={direction}
            initial={shouldReduce ? { opacity: 0 } : { opacity: 0, x: direction > 0 ? 28 : -28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={shouldReduce ? { opacity: 0 } : { opacity: 0, x: direction > 0 ? -28 : 28 }}
            transition={{ duration: shouldReduce ? 0.1 : 0.22, ease: [0.16, 1, 0.3, 1] }}
            draggable={false}
            ref={(el) => {
              if (el && el.complete && el.naturalWidth > 0) updateSlideRatio(el)
            }}
            onLoad={(e) => updateSlideRatio(e.currentTarget)}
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
          const ratio = w > 0 && h > 0 ? Number((w / h).toFixed(4)) : null
          if (urlIsTinyFavicon || (w > 0 && h > 0 && w <= 128 && h <= 128)) {
            setIsTinyIcon(true)
            onMediaStatus?.({ hasRealCover: false, isTinyIcon: true, isPortrait: portrait, ratio })
          } else {
            if ((autoContainPortrait && portrait) || (autoContainNonWide && nonWide)) {
              setIsContained(true)
            }
            onMediaStatus?.({ hasRealCover: true, isTinyIcon: false, isPortrait: portrait, ratio })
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

const SPAM_OR_SCRAPER_HOSTS = new Set([
  'trustpilot.com',
  'semrush.com',
  'urlscan.io',
  'urlebird.com',
  'socialcounts.org',
  'similarweb.com',
  'scamadviser.com',
  'isitdownrightnow.com',
])

const BARE_ROOT_PLATFORM_HOSTS = new Set([
  'github.com',
  'youtube.com',
  'youtu.be',
  'instagram.com',
  'facebook.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'tiktok.com',
  'threads.com',
  'threads.net',
  'imdb.com',
  'google.com',
  'patreon.com',
  'curseforge.com',
  'modrinth.com',
  'mcmod.cn',
  'pinterest.com',
  'linkedin.com',
])

const LINK_TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'dclid', 'msclkid', 'igsh', 'igshid', 'si', 't', 's', 'feature', 'context', 'ref', 'ref_src', 'mibextid', 'sender_device',
])

export function canonicalizeLinkUrl(raw) {
  const s = String(raw || '').trim()
  if (!s || !/^https?:\/\//i.test(s)) return s
  try {
    const u = new URL(s)
    u.protocol = 'https:'
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '')
    const kept = []
    for (const [k, v] of u.searchParams.entries()) {
      if (!k.toLowerCase().startsWith('utm_') && !LINK_TRACKING_PARAMS.has(k.toLowerCase())) {
        kept.push([k, v])
      }
    }
    u.search = kept.length > 0 ? `?${new URLSearchParams(kept).toString()}` : ''
    u.hash = ''
    u.pathname = u.pathname === '/' ? '/' : u.pathname.replace(/\/+$/, '')
    return u.toString()
  } catch {
    return s
  }
}

export function isUsefulExternalLink(url, type = '') {
  const lowType = String(type || '').toLowerCase().trim()
  if (['slide', 'image', 'photo', 'avatar', 'video', 'mp4'].includes(lowType)) return false
  const raw = String(url || '').trim()
  if (!raw || raw.startsWith('/api/')) return false
  if (/^https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/search|bing\.com\/search|duckduckgo\.com\/\?q=|imdb\.com\/find)\b/i.test(raw)) return false
  try {
    const u = new URL(raw)
    if (!['http:', 'https:'].includes(u.protocol)) return false
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    if (!host || host === 'localhost' || host === '127.0.0.1') return false
    if (/(?:^|\.)(?:fbcdn\.net|scontent[^.]*\.|cdninstagram\.com|igsonar\.com)$/i.test(host)) return false
    if (SPAM_OR_SCRAPER_HOSTS.has(host) || [...SPAM_OR_SCRAPER_HOSTS].some((sp) => host.endsWith(`.${sp}`))) return false
    if (host === 'facebook.com' && u.pathname.toLowerCase().includes('/fb-answers')) return false
    const p = u.pathname.replace(/\/+$/, '')
    if ((!p || p === '/') && !u.search && BARE_ROOT_PLATFORM_HOSTS.has(host)) return false
    if (/\.(?:mp4|mov|webm|mkv|jpg|jpeg|png|webp|avif)$/i.test(p) && (p.includes('/v/') || p.includes('/o1/'))) return false
    return true
  } catch {
    return false
  }
}

export function buildCuratedLinks(item, harvestedLinks = []) {
  const entity = normalizeEntity(item)
  const extra = normalizeExtraData(item)
  const sourceCanon = item?.url ? canonicalizeLinkUrl(item.url).toLowerCase() : ''

  const rawActions = normalizeArray(entity?.actions).map((a) => ({
    title: a?.label || a?.title || getDomain(a?.url),
    url: a?.url,
    type: entity?.category || item?.category || 'tool',
    detail: entity?.subtitle || entity?.synopsis || '',
    _priorityBoost: 55,
  }))
  const rawRes = normalizeArray(item?.resources)
  const rawExtraLinks = normalizeArray(extra?.links)
  const rawEntityLinks = normalizeArray(extra?.entities).flatMap((ent) => {
    if (!ent || typeof ent !== 'object') return []
    const entType = ent.type || ent.kind || 'reference'
    const out = []
    if (ent.url && ent.url_verified !== false) {
      out.push({
        title: ent.name || ent.title,
        url: ent.url,
        type: entType,
        detail: ent.detail || ent.subtitle || '',
        _priorityBoost: 45,
      })
    }
    if (Array.isArray(ent.links)) {
      for (const lnk of ent.links) {
        if (lnk && lnk.url && lnk.url_verified !== false) {
          out.push({
            title: lnk.label || ent.name || ent.title,
            url: lnk.url,
            type: entType,
            detail: ent.detail || '',
            _priorityBoost: 42,
          })
        }
      }
    }
    return out
  })
  const rawHarvested = Array.isArray(harvestedLinks) ? harvestedLinks : []

  const allCandidates = [...rawActions, ...rawEntityLinks, ...rawRes, ...rawExtraLinks, ...rawHarvested]
  const byUrl = new Map()

  for (const r of allCandidates) {
    if (!r || typeof r !== 'object') continue
    const rawUrl = r.normalized_url || r.url || r.href || ''
    const rawType = r.type || r.kind || 'reference'
    if (!isUsefulExternalLink(rawUrl, rawType)) continue

    const canon = canonicalizeLinkUrl(rawUrl)
    const canonKey = canon.toLowerCase()
    if (sourceCanon && canonKey === sourceCanon) continue

    const domain = getDomain(canon)
    const candidateTitle = String(r.title || r.name || '').trim()
    const rawDetail = String(r.detail || r.description || '').trim()
    const cleanDetail = (/^link from content$/i.test(rawDetail) || /^search for\b/i.test(rawDetail) || /^https?:\/\//i.test(rawDetail))
      ? ''
      : rawDetail
    const normType = String(rawType || 'reference').toLowerCase()
    const hasMeaningfulTitle = Boolean(candidateTitle && candidateTitle.toLowerCase() !== domain && !/^link from content$/i.test(candidateTitle))
    const deriveReadableTitle = (uStr, dom) => {
      try {
        const uObj = new URL(uStr)
        const segs = uObj.pathname.split('/').filter(Boolean).filter((s) => !/^(en|en-us|mc-mods|mod|mods|class|article|blog|watch|cw)$/i.test(s) && !/^\d{4,}$/.test(s))
        if (segs.length > 0) {
          const slug = decodeURIComponent(segs[segs.length - 1] === 'files' && segs.length > 1 ? `${segs[segs.length - 2]} files` : segs[segs.length - 1])
            .replace(/\.(html|php|aspx)$/i, '')
            .replace(/[-_]+/g, ' ')
            .trim()
          if (slug && slug.length >= 3 && !/^[a-z0-9]{10,}$/i.test(slug)) {
            const titled = slug.replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
            return dom ? `${titled} · ${dom}` : titled
          }
        }
      } catch {}
      return dom || uStr
    }

    const existing = byUrl.get(canonKey)
    if (!existing) {
      byUrl.set(canonKey, {
        title: hasMeaningfulTitle ? candidateTitle : deriveReadableTitle(canon, domain),
        url: canon,
        type: normType === 'other' || normType === 'link' ? 'reference' : normType,
        description: cleanDetail || domain,
        saved: Boolean(r.saved_item_id || r.saved),
        domain,
        _hasMeaningfulTitle: hasMeaningfulTitle,
        _hasDetail: Boolean(cleanDetail),
        _priorityBoost: r._priorityBoost || 0,
      })
    } else {
      if (hasMeaningfulTitle && !existing._hasMeaningfulTitle) {
        existing.title = candidateTitle
        existing._hasMeaningfulTitle = true
      }
      if (cleanDetail && !existing._hasDetail) {
        existing.description = cleanDetail
        existing._hasDetail = true
      }
      if (existing.type === 'reference' && normType !== 'reference' && normType !== 'link' && normType !== 'other') {
        existing.type = normType
      }
      existing.saved = existing.saved || Boolean(r.saved_item_id || r.saved)
      existing._priorityBoost = Math.max(existing._priorityBoost, r._priorityBoost || 0)
    }
  }

  let items = Array.from(byUrl.values())

  // Drop bare homepages whenever a deeper link exists on the exact same domain
  const deepHosts = new Set()
  for (const it of items) {
    try {
      const u = new URL(it.url)
      if ((u.pathname && u.pathname !== '/') || u.search) {
        deepHosts.add(it.domain)
      }
    } catch {}
  }
  items = items.filter((it) => {
    try {
      const u = new URL(it.url)
      if ((!u.pathname || u.pathname === '/') && !u.search && deepHosts.has(it.domain)) {
        return false
      }
    } catch {}
    return true
  })

  // Collapse CurseForge /files/<id> child entries when parent mod root page exists
  const allUrlSet = new Set(items.map((it) => it.url.toLowerCase()))
  items = items.filter((it) => {
    const fileMatch = it.url.match(/^(https:\/\/curseforge\.com\/[^?#]+?)\/files\/\d+/i)
    if (fileMatch && allUrlSet.has(fileMatch[1].toLowerCase())) {
      return false
    }
    return true
  })

  // Keyword relevance matching against title/entity
  const topicWords = String(item?.title || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !['with', 'your', 'from', 'this', 'that', 'edition', 'world'].includes(w))

  const scoreLink = (it) => {
    let s = it._priorityBoost || 0
    const primaryTypes = new Set(['tool', 'app', 'software', 'product', 'game', 'movie', 'book', 'recipe', 'place', 'website'])
    if (primaryTypes.has(it.type)) s += 100
    else if (['person', 'author', 'creator'].includes(it.type)) s += 45
    else s += 25

    if (it._hasMeaningfulTitle) s += 25
    if (it._hasDetail) s += 15

    const hay = `${it.title} ${it.url} ${it.description}`.toLowerCase()
    for (const kw of topicWords) {
      if (hay.includes(kw)) s += 24
    }
    if (/curseforge\.com\/minecraft\/mc-mods\/|modrinth\.com\/mod\/|modpackindex\.com\/mod\//i.test(it.url)) s += 38
    else if (/curseforge\.com|modrinth\.com|github\.com\/[^/]+\/[^/]+/i.test(it.url)) s += 14
    return s
  }

  items.sort((a, b) => scoreLink(b) - scoreLink(a))
  return items
}

export function PcLinksTab({ item, harvestedLinks = [], onPatchItem, toast }) {
  const [addingLink, setAddingLink] = useState(false)
  const [newUrl, setNewUrl] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [savingMap, setSavingMap] = useState({})

  const resources = useMemo(
    () => buildCuratedLinks(item, harvestedLinks),
    [item, harvestedLinks]
  )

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
      {item?.url && (() => {
        const srcPlat = getLinkPlatform(item.url, item.kind, item.title || '')
        return (
          <div
            className="pc-card-compact"
            role="button"
            tabIndex={0}
            style={{ cursor: 'pointer' }}
            onClick={() => window.open(item.url, '_blank', 'noopener,noreferrer')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                window.open(item.url, '_blank', 'noopener,noreferrer')
              }
            }}
          >
            <div className="pc-card-head" style={{ marginBottom: 10 }}>
              <div className="pc-card-title">Source link</div>
              <span className="pc-badge pc-kind-pill">
                {srcPlat.badgeText || 'Original'}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span className="pc-link-icon" style={{ background: srcPlat.iconBg || 'var(--pc-surf3)' }}>
                <PcLinkFavicon url={item.url} title={item.title} explicitType={item.kind || 'link'} size={22} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="pc-clamp1" style={{ fontSize: 14.5, fontWeight: 650 }}>
                  {item.title || item.url}
                </div>
                <div className="pc-clamp1" style={{ fontSize: 12.5, color: 'var(--pc-mute)', marginTop: 2 }}>
                  {item.site || srcPlat.domain || getDomain(item.url)}
                </div>
              </div>
              <button
                type="button"
                className="pc-btn s"
                onClick={(e) => {
                  e.stopPropagation()
                  window.open(item.url, '_blank', 'noopener,noreferrer')
                }}
              >
                <PcIcon name="external" size={14} />
                Open
              </button>
            </div>
          </div>
        )
      })()}

      <div className="pc-section">
        <div className="pc-section-head">
          <h2 className="pc-section-title">Referenced resources</h2>
          <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
            {resources.length}
          </span>
        </div>

        <div className="pc-card pc-links-card">
          {resources.length === 0 ? (
            <div style={{ padding: '18px 8px', fontSize: 13, color: 'var(--pc-mute)' }}>
              No referenced links extracted for this item.
            </div>
          ) : (() => {
            const primaryList = resources.filter((r) => (r._priorityBoost || 0) >= 20 || ['tool', 'app', 'software', 'product', 'game', 'movie', 'book', 'recipe', 'place', 'website', 'repo', 'library', 'mod'].includes(String(r.type || '').toLowerCase()))
            const secondaryList = resources.filter((r) => !primaryList.includes(r))
            const showGroupSplit = primaryList.length > 0 && secondaryList.length > 0
            const renderLinkRow = (res, idx) => {
              const saveState = savingMap[idx] || (res.saved ? 'saved' : null)
              const plat = getLinkPlatform(res.url, res.type, `${res.title || ''} ${res.description || ''}`)
              const badgeLabel = (res.type && !['other', 'link', 'reference'].includes(String(res.type).toLowerCase()))
                ? res.type
                : (plat.badgeText || 'Link')
              return (
                <div
                  key={`${res.url || res.title}-${idx}`}
                  role={res.url ? 'button' : undefined}
                  tabIndex={res.url ? 0 : undefined}
                  className={`pc-link-row ${res.url ? 'is-clickable' : ''}`}
                  onClick={() => res.url && window.open(res.url, '_blank', 'noopener,noreferrer')}
                  onKeyDown={(e) => {
                    if (res.url && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      window.open(res.url, '_blank', 'noopener,noreferrer')
                    }
                  }}
                >
                  <span className="pc-link-icon" style={{ background: plat.iconBg || 'var(--pc-surf3)' }}>
                    <PcLinkFavicon url={res.url} title={res.title} explicitType={res.type} subtitle={res.description} size={22} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="pc-clamp1" style={{ fontSize: 14, fontWeight: 650 }}>
                      {res.title}
                    </div>
                    {res.description && (
                      <div className="pc-clamp1" style={{ fontSize: 12.5, color: 'var(--pc-mute)', marginTop: 2 }}>
                        {res.description}
                      </div>
                    )}
                  </div>
                  <span className="pc-badge pc-kind-pill">
                    {badgeLabel}
                  </span>
                  {saveState === 'saved' ? (
                    <span className="pc-badge ok" onClick={(e) => e.stopPropagation()}>Saved</span>
                  ) : (
                    res.url && (
                      <button
                        type="button"
                        className="pc-btn t"
                        style={{ height: 32, padding: '0 10px' }}
                        disabled={saveState === 'saving'}
                        onClick={(e) => {
                          e.stopPropagation()
                          handleSaveResourceToLibrary(res, idx)
                        }}
                      >
                        <PcIcon name="plus" size={14} />
                        {saveState === 'saving' ? 'Saving…' : 'Save'}
                      </button>
                    )
                  )}
                  {res.url && (
                    <button
                      type="button"
                      aria-label={`Open ${res.title}`}
                      className="pc-btn s pc-btn-icon"
                      style={{ height: 32, width: 32 }}
                      onClick={(e) => {
                        e.stopPropagation()
                        window.open(res.url, '_blank', 'noopener,noreferrer')
                      }}
                    >
                      <PcIcon name="external" size={14} />
                    </button>
                  )}
                </div>
              )
            }
            if (!showGroupSplit) {
              return resources.map((res, idx) => renderLinkRow(res, idx))
            }
            return (
              <>
                <div className="pc-link-group-divider">
                  <span>Primary links</span>
                  <span className="pc-mono">{primaryList.length}</span>
                </div>
                {primaryList.map((res) => renderLinkRow(res, resources.indexOf(res)))}
                <div className="pc-link-group-divider" style={{ marginTop: 12 }}>
                  <span>More references</span>
                  <span className="pc-mono">{secondaryList.length}</span>
                </div>
                {secondaryList.map((res) => renderLinkRow(res, resources.indexOf(res)))}
              </>
            )
          })()}

          <div style={{ padding: '14px 20px' }}>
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

export function PcFoundInPostSection({
  item,
  foundItems = [],
  savedSourceRefs,
  savedNotesByRef,
  onOpenEntityItem,
  onOpenSavedNote,
  onSavedNote,
  toast,
}) {
  const [savingKeys, setSavingKeys] = useState(() => new Set())
  const [savedKeys, setSavedKeys] = useState(() => new Set())
  const [savingAll, setSavingAll] = useState(false)
  const [failedPosters, setFailedPosters] = useState(() => new Set())

  const isSaved = useCallback(
    (ent, key) =>
      Boolean(
        ent?.saved_item_id ||
          ent?.saved ||
          savedKeys.has(key) ||
          (ent?.source_ref && savedSourceRefs?.has?.(ent.source_ref))
      ),
    [savedKeys, savedSourceRefs]
  )

  const handleSaveOne = async (ent, key, e) => {
    e?.stopPropagation?.()
    if (!ent || savingKeys.has(key)) return
    const existing = ent?.source_ref ? savedNotesByRef?.get?.(ent.source_ref) : null
    if (existing && onOpenSavedNote) {
      onOpenSavedNote(existing)
      return
    }
    if (isSaved(ent, key)) return

    setSavingKeys((prev) => new Set(prev).add(key))
    try {
      const payload = buildLibraryNotePayload(item, ent)
      const created = await api.addLibraryItem(payload)
      setSavedKeys((prev) => new Set(prev).add(key))
      onSavedNote?.(created, ent)
      toast?.(`Saved "${ent.title}" as Note`, 'ok')
    } catch (err) {
      toast?.(err?.message || 'Failed to save note', 'err')
    } finally {
      setSavingKeys((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  const unsavedList = useMemo(
    () =>
      foundItems.filter((ent, idx) => {
        const key = ent.id || `${ent.title}-${idx}`
        return !isSaved(ent, key)
      }),
    [foundItems, isSaved]
  )

  const handleSaveAll = async () => {
    if (savingAll || unsavedList.length === 0) return
    setSavingAll(true)
    let okCount = 0
    try {
      for (let idx = 0; idx < foundItems.length; idx += 1) {
        const ent = foundItems[idx]
        const key = ent.id || `${ent.title}-${idx}`
        if (isSaved(ent, key)) continue
        const payload = buildLibraryNotePayload(item, ent)
        const created = await api.addLibraryItem(payload)
        setSavedKeys((prev) => new Set(prev).add(key))
        onSavedNote?.(created, ent)
        okCount += 1
      }
      if (okCount > 0) toast?.(`Saved ${okCount} note${okCount > 1 ? 's' : ''}`, 'ok')
    } catch (err) {
      toast?.(err?.message || 'Failed to save all notes', 'err')
    } finally {
      setSavingAll(false)
    }
  }

  if (!Array.isArray(foundItems) || foundItems.length === 0) return null

  return (
    <div className="pc-section">
      <div className="pc-section-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 className="pc-section-title">Found in this post</h2>
          <span className="pc-badge pc-mono" style={{ fontSize: 11 }}>{foundItems.length}</span>
        </div>
        {unsavedList.length > 0 && (
          <button
            type="button"
            className="pc-btn t"
            style={{ height: 32, fontSize: 12.5, padding: '0 12px' }}
            onClick={handleSaveAll}
            disabled={savingAll}
          >
            <PcIcon name="plus" size={13} />
            {savingAll ? 'Saving…' : `Save all (${unsavedList.length})`}
          </button>
        )}
      </div>

      <div className="pc-card pc-found-card">
        {foundItems.map((ent, idx) => {
          const key = ent.id || `${ent.title}-${idx}`
          const kindRaw = String(ent.type || ent.kind || 'item').trim()
          const kindLabel = kindRaw.charAt(0).toUpperCase() + kindRaw.slice(1).toLowerCase()
          const rawPoster = ent.poster && !failedPosters.has(ent.poster) ? safeHttpUrl(ent.poster) : null
          const primaryLink = Array.isArray(ent.links) && ent.links.length > 0
            ? ent.links.find((l) => l.url && l.url_verified !== false) || ent.links[0]
            : null
          const plat = getLinkPlatform(primaryLink?.url || ent.url || '', kindRaw, `${ent.title || ''} ${ent.subtitle || ''} ${ent.detail || ''}`)
          const specsList = Array.isArray(ent.specs) ? ent.specs.filter(Boolean).slice(0, 6) : []
          const saved = isSaved(ent, key)
          const saving = savingKeys.has(key)
          const verifiedUrl = safeHttpUrl(primaryLink?.url || (ent.url_verified !== false ? ent.url : ''))
          const searchUrl = safeHttpUrl(ent.search_url)

          return (
            <div
              key={key}
              role="button"
              tabIndex={0}
              className="pc-found-row"
              onClick={() => onOpenEntityItem?.(ent)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpenEntityItem?.(ent)
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                <div
                  className="pc-found-icon-box"
                  style={{ background: plat.iconBg || 'var(--pc-surf2)' }}
                >
                  {rawPoster ? (
                    <img
                      src={rawPoster}
                      alt=""
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      onError={() => setFailedPosters((prev) => new Set(prev).add(rawPoster))}
                    />
                  ) : (
                    <RealLinkIcon
                      url={primaryLink?.url || ent.url || ''}
                      explicitType={kindRaw}
                      name={ent.title}
                      subtitle={ent.subtitle || ent.detail || ''}
                      size={22}
                    />
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--pc-ink)', letterSpacing: '-0.01em' }}>
                      {ent.title}
                    </span>
                    <span className="pc-badge pc-kind-pill">
                      {kindLabel}
                    </span>
                  </div>
                  {(ent.detail || ent.note) && (
                    <div
                      style={{
                        fontSize: 13.5,
                        lineHeight: '20px',
                        color: 'var(--pc-mute)',
                        marginTop: 4,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {ent.detail || ent.note}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
                  <button
                    type="button"
                    className={saved ? 'pc-btn s' : 'pc-btn g'}
                    style={{
                      height: 32,
                      fontSize: 12.5,
                      padding: '0 10px',
                      ...(saved ? { background: 'var(--pc-okbg)', color: 'var(--pc-ok)', borderColor: 'transparent' } : {}),
                    }}
                    onClick={(e) => handleSaveOne(ent, key, e)}
                    disabled={saving}
                  >
                    {saving ? 'Saving…' : saved ? 'Saved' : 'Save note'}
                  </button>
                  <span style={{ color: 'var(--pc-mute2)', display: 'inline-flex' }}>
                    <PcIcon name="chevronRight" size={16} />
                  </span>
                </div>
              </div>

              {(specsList.length > 0 || verifiedUrl || searchUrl) && (
                <div
                  className="pc-found-meta-row"
                  onClick={(e) => e.stopPropagation()}
                >
                  {specsList.map((sp, spIdx) => (
                    <span
                      key={spIdx}
                      className="pc-badge pc-spec-pill"
                    >
                      {sp}
                    </span>
                  ))}
                  {specsList.length > 0 && (verifiedUrl || searchUrl) && (
                    <span className="pc-inline-divider" aria-hidden="true" />
                  )}
                  {verifiedUrl && (
                    <a
                      href={verifiedUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="pc-badge pc-link-action-pill"
                    >
                      <RealLinkIcon url={verifiedUrl} explicitType={kindRaw} name={primaryLink?.label || ent.title} size={13} />
                      <span>{primaryLink?.label || getDomain(verifiedUrl) || 'Open link'}</span>
                      <PcIcon name="external" size={11} />
                    </a>
                  )}
                  {!verifiedUrl && searchUrl && (
                    <a
                      href={searchUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="pc-badge pc-link-search-pill"
                    >
                      <span>Search web</span>
                      <PcIcon name="external" size={11} />
                    </a>
                  )}
                </div>
              )}
            </div>
          )
        })}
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
